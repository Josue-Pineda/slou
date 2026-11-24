import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isEventId, loyaltyEnabled } from "./rules";
import { localToday, tz } from "./util";
import { validRules } from "./package-rules";

export interface ProductRow {
  id: string;
  name: string;
  category: "smoothie" | "merch" | "other";
  group_name: string | null;
  price_cents: number;
  cost_cents: number | null;
  earns_stamp: number;
  track_stock: number;
  active: number;
  sort: number;
  stock: number | null;
  package_credits: number | null;
  package_days: number | null;
  description: string | null;
  site_section: SiteSection | null;
  buy_url: string | null;
  sell_online: number;
  booking_rules: string;
}

export type SiteSection = "new" | "more" | "club";
export const SITE_SECTIONS: SiteSection[] = ["new", "more", "club"];

const CATEGORIES = ["smoothie", "merch", "other"] as const;
const DEFAULT_GROUP = { smoothie: "Smoothies", merch: "Tienda", other: "Bebidas" } as const;

export const PRODUCT_SELECT = `
  SELECT p.id, p.name, p.category, p.group_name, p.price_cents, p.cost_cents, p.earns_stamp, p.track_stock, p.active, p.sort, p.package_credits, p.package_days,
         p.description, p.site_section, p.buy_url, p.sell_online, p.booking_rules,
         CASE WHEN p.track_stock = 1
              THEN (SELECT COALESCE(SUM(m.qty), 0) FROM inventory_movements m WHERE m.product_id = p.id)
         END AS stock
  FROM products p`;

export const groupOf = (p: Pick<ProductRow, "group_name" | "category">) => p.group_name || DEFAULT_GROUP[p.category];
export const stockStatus = (stock: number | null): "out" | "low" | "ok" =>
  (stock ?? 0) <= 0 ? "out" : (stock ?? 0) <= 3 ? "low" : "ok";

export const productView = (p: ProductRow) => ({
  id: p.id,
  name: p.name,
  category: p.category,
  group: groupOf(p),
  priceCents: p.price_cents,
  costCents: p.cost_cents,
  earnsStamp: p.earns_stamp === 1,
  trackStock: p.track_stock === 1,
  active: p.active === 1,
  sort: p.sort,
  stock: p.stock,
  stockStatus: p.track_stock === 1 ? stockStatus(p.stock) : null,
  // A class package: credits null = unlimited, valid for `days` from the sale.
  package: p.package_days ? { credits: p.package_credits, days: p.package_days } : null,
  description: p.description,
  siteSection: p.site_section,
  buyUrl: p.buy_url,
  // Clients can buy it themselves with Stripe Checkout (packages only).
  sellOnline: p.sell_online === 1,
  bookingRules: JSON.parse(p.booking_rules),
});

const cleanText = (v: unknown, max: number) => {
  if (typeof v !== "string") return null;
  const n = v.trim().replace(/\s+/g, " ");
  return n.length >= 1 && n.length <= max ? n : null;
};
const isMoney = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000_000;
const isCount = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;
export const PACKAGE_GROUP = "Paquetes de clases";

// Per card-holder sale that includes this product: the stamps it should have
// earned if the product were a smoothie, minus the ones it already got. Counting
// against what the sale already holds makes a repeated type flip give nothing twice.
const MISSING_STAMPS = `
  SELECT s.id AS sale_id, s.customer_id,
         (SELECT COALESCE(SUM(x.qty), 0) FROM sale_items x
           WHERE x.sale_id = s.id AND x.is_reward = 0 AND (x.category = 'smoothie' OR x.product_id = ?1))
       - (SELECT COALESCE(SUM(e.qty), 0) FROM stamp_events e WHERE e.sale_id = s.id AND e.kind IN ('stamp', 'adjust')) AS missing
  FROM sales s
  WHERE s.voided_at IS NULL AND s.customer_id IS NOT NULL AND s.customer_id <> s.staff_id
    AND EXISTS (SELECT 1 FROM sale_items i WHERE i.sale_id = s.id AND i.product_id = ?1 AND i.is_reward = 0)`;

async function loadProduct(c: Context<AppEnv>, id: string) {
  return c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(id).first<ProductRow>();
}

export function registerProductRoutes(app: Hono<AppEnv>) {
  // Public: the smoothie names for the "favorite smoothie" question at sign-up.
  app.get("/menu", async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name FROM products WHERE active = 1 AND category = 'smoothie' ORDER BY sort, name",
    ).all<{ id: string; name: string }>();
    return c.json({ smoothies: results });
  });

  // What the point of sale shows: active products only.
  app.get("/staff/products", requireRole("staff"), async (c) => {
    const { results } = await c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.active = 1 ORDER BY p.category, p.group_name, p.sort, p.name`).all<ProductRow>();
    return c.json({ products: results.map(productView) });
  });

  // Catalog management, open to reception: every change is attributed below.
  app.get("/staff/catalog", requireRole("staff"), async (c) => {
    const { results } = await c.env.DB.prepare(`${PRODUCT_SELECT} ORDER BY p.active DESC, p.category, p.group_name, p.sort, p.name`).all<ProductRow>();
    const groups = [...new Set(results.filter((p) => p.category !== "smoothie").map(groupOf))].sort((a, b) => a.localeCompare(b, "es"));
    return c.json({ products: results.map(productView), groups });
  });

  app.post("/staff/catalog", requireRole("staff"), async (c) => {
    const b = await c.req.json<{ name?: string; category?: string; group?: string; priceCents?: number; costCents?: number | null; trackStock?: boolean; initialStock?: number; package?: { credits?: number | null; days?: number } | null; bookingRules?: unknown }>();
    const name = cleanText(b.name, 60);
    const category = CATEGORIES.find((k) => k === b.category);
    if (!name) return c.json({ error: "invalid_product_name" }, 400);
    if (!category) return c.json({ error: "invalid_category" }, 400);
    if (!isMoney(b.priceCents)) return c.json({ error: "invalid_price" }, 400);
    // Packages are sold like "other" items, with no stock and no stamps.
    const pack = b.package ?? null;
    if (pack && (category !== "other" || !isCount(pack.days, 366) || (pack.credits != null && !isCount(pack.credits, 500)))) return c.json({ error: "invalid_package" }, 400);
    if (b.costCents != null && !isMoney(b.costCents)) return c.json({ error: "invalid_cost" }, 400);
    // Booking terms are set from Configuración by an admin, with the same checks
    // as PATCH /admin/packages/rules/:id, so the package is born with them.
    if (b.bookingRules !== undefined) {
      if (c.get("user").role !== "admin") return c.json({ error: "forbidden" }, 403);
      if (!pack || !validRules(b.bookingRules)) return c.json({ error: "invalid_package" }, 400);
    }
    const rules = b.bookingRules !== undefined ? JSON.stringify(b.bookingRules) : "{}";
    const group = category === "smoothie" ? null : pack ? PACKAGE_GROUP : b.group ? cleanText(b.group, 40) : null;
    if (b.group && category !== "smoothie" && !group) return c.json({ error: "invalid_group" }, 400);
    const dup = await c.env.DB.prepare("SELECT 1 FROM products WHERE LOWER(name) = LOWER(?)").bind(name).first();
    if (dup) return c.json({ error: "product_exists" }, 409);
    // Smoothies earn stamps and are made to order; shop items are counted.
    const trackStock = !pack && (b.trackStock ?? category === "merch");
    const id = crypto.randomUUID();
    const user = c.get("user");
    const stmts = [
      c.env.DB.prepare(
        `INSERT INTO products (id, name, category, group_name, price_cents, cost_cents, earns_stamp, track_stock, package_credits, package_days, booking_rules, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, name, category, group, b.priceCents, b.costCents ?? null, category === "smoothie" ? 1 : 0, trackStock ? 1 : 0, pack ? pack.credits ?? null : null, pack ? pack.days : null, rules, user.id, now()),
      c.env.DB.prepare("INSERT INTO product_changes (id, product_id, field, old_value, new_value, staff_id, created_at) VALUES (?, ?, 'created', NULL, ?, ?, ?)")
        .bind(crypto.randomUUID(), id, name, user.id, now()),
    ];
    if (rules !== "{}") stmts.push(c.env.DB.prepare("INSERT INTO product_changes (id, product_id, field, old_value, new_value, staff_id, created_at) VALUES (?, ?, 'booking_rules', '{}', ?, ?, ?)").bind(crypto.randomUUID(), id, rules, user.id, now()));
    if (trackStock && Number.isInteger(b.initialStock) && b.initialStock! > 0) {
      stmts.push(
        c.env.DB.prepare(
          "INSERT INTO inventory_movements (id, product_id, qty, kind, staff_id, note, created_at) VALUES (?, ?, ?, 'restock', ?, 'Inventario inicial', ?)",
        ).bind(crypto.randomUUID(), id, b.initialStock, user.id, now()),
      );
    }
    await c.env.DB.batch(stmts);
    return c.json({ product: productView((await loadProduct(c, id))!) });
  });

  app.patch("/staff/catalog/:id", requireRole("staff"), async (c) => {
    const id = c.req.param("id");
    const cur = await loadProduct(c, id);
    if (!cur) return c.json({ error: "product_not_found" }, 404);
    const b = await c.req.json<{ name?: string; category?: string; group?: string | null; priceCents?: number; costCents?: number | null; active?: boolean; sort?: number; grantStamps?: boolean; package?: { credits?: number | null; days?: number };
      description?: string | null; siteSection?: string | null; buyUrl?: string | null; sellOnline?: boolean }>();

    const next = { ...cur };
    // The type decides stamps and stock, and every sale line copies it. A product
    // that was set up with the wrong type can still be fixed after it sold: the
    // past lines are relabeled too (sales stay with the same customers), but only
    // an admin can do it because it rewrites what reports and cards show.
    let kindChange = false;
    let sold = false;
    if (b.category !== undefined && b.category !== cur.category) {
      const category = CATEGORIES.find((k) => k === b.category);
      if (!category) return c.json({ error: "invalid_category" }, 400);
      if (cur.package_days) return c.json({ error: "invalid_package" }, 400);
      sold = !!(await c.env.DB.prepare("SELECT 1 FROM sale_items WHERE product_id = ? LIMIT 1").bind(id).first());
      if (sold && c.get("user").role !== "admin") return c.json({ error: "kind_locked" }, 403);
      next.category = category;
      next.earns_stamp = category === "smoothie" ? 1 : 0;
      next.track_stock = category === "merch" ? 1 : 0;
      if (category === "smoothie") next.group_name = null;
      kindChange = true;
    }
    if (b.name !== undefined) {
      const name = cleanText(b.name, 60);
      if (!name) return c.json({ error: "invalid_product_name" }, 400);
      if (name.toLowerCase() !== cur.name.toLowerCase()) {
        const dup = await c.env.DB.prepare("SELECT 1 FROM products WHERE LOWER(name) = LOWER(?) AND id <> ?").bind(name, id).first();
        if (dup) return c.json({ error: "product_exists" }, 409);
      }
      next.name = name;
    }
    if (b.group !== undefined && next.category !== "smoothie") {
      const group = b.group ? cleanText(b.group, 40) : null;
      if (b.group && !group) return c.json({ error: "invalid_group" }, 400);
      next.group_name = group;
    }
    if (b.priceCents !== undefined) {
      if (!isMoney(b.priceCents)) return c.json({ error: "invalid_price" }, 400);
      next.price_cents = b.priceCents;
    }
    if (b.costCents !== undefined) {
      if (b.costCents !== null && !isMoney(b.costCents)) return c.json({ error: "invalid_cost" }, 400);
      next.cost_cents = b.costCents;
    }
    if (b.package !== undefined) {
      // Only an existing package changes its terms; what was already sold keeps the old ones.
      if (!cur.package_days || !b.package || !isCount(b.package.days, 366) || (b.package.credits != null && !isCount(b.package.credits, 500))) return c.json({ error: "invalid_package" }, 400);
      next.package_credits = b.package.credits ?? null;
      next.package_days = b.package.days;
    }
    if (b.active !== undefined) next.active = b.active ? 1 : 0;
    if (Number.isInteger(b.sort)) next.sort = b.sort!;
    // What the public website shows: only an admin changes it.
    if (b.description !== undefined || b.siteSection !== undefined || b.buyUrl !== undefined || b.sellOnline !== undefined) {
      if (c.get("user").role !== "admin") return c.json({ error: "forbidden" }, 403);
      if (b.description !== undefined) next.description = typeof b.description === "string" && b.description.trim() ? b.description.trim().slice(0, 1500) : null;
      if (b.siteSection !== undefined) {
        if (b.siteSection !== null && !SITE_SECTIONS.includes(b.siteSection as SiteSection)) return c.json({ error: "invalid_section" }, 400);
        next.site_section = (b.siteSection as SiteSection) ?? null;
      }
      if (b.buyUrl !== undefined) {
        if (b.buyUrl && !/^https:\/\/[^\s]{4,300}$/.test(b.buyUrl)) return c.json({ error: "invalid_url" }, 400);
        next.buy_url = b.buyUrl || null;
      }
      if (b.sellOnline !== undefined) {
        if (b.sellOnline && !next.package_days) return c.json({ error: "online_needs_package" }, 400);
        next.sell_online = b.sellOnline ? 1 : 0;
      }
    }

    // One history row per field that actually changed.
    const fields: [string, unknown, unknown][] = [
      ["category", cur.category, next.category],
      ["name", cur.name, next.name],
      ["group", cur.group_name, next.group_name],
      ["price", cur.price_cents, next.price_cents],
      ["cost", cur.cost_cents, next.cost_cents],
      ["active", cur.active, next.active],
      ["package_credits", cur.package_credits, next.package_credits],
      ["package_days", cur.package_days, next.package_days],
      ["description", cur.description, next.description],
      ["site_section", cur.site_section, next.site_section],
      ["buy_url", cur.buy_url, next.buy_url],
      ["sell_online", cur.sell_online, next.sell_online],
    ];
    const user = c.get("user");
    const at = now();
    const db = c.env.DB;
    const stmts = [
      db.prepare(
        `UPDATE products SET name = ?, category = ?, group_name = ?, price_cents = ?, cost_cents = ?, earns_stamp = ?, track_stock = ?, active = ?, sort = ?, package_credits = ?, package_days = ?,
                description = ?, site_section = ?, buy_url = ?, sell_online = ?
         WHERE id = ?`,
      ).bind(next.name, next.category, next.group_name, next.price_cents, next.cost_cents, next.earns_stamp, next.track_stock, next.active, next.sort, next.package_credits, next.package_days,
        next.description, next.site_section, next.buy_url, next.sell_online, id),
      ...fields
        .filter(([, a, z]) => a !== z)
        .map(([field, a, z]) =>
          db.prepare("INSERT INTO product_changes (id, product_id, field, old_value, new_value, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind(crypto.randomUUID(), id, field, a === null ? null : String(a), z === null ? null : String(z), user.id, at),
        ),
    ];
    let stampsGranted = 0;
    if (kindChange && sold) {
      // Past lines take the corrected type, so smoothie counts and reports follow.
      stmts.push(db.prepare("UPDATE sale_items SET category = ? WHERE product_id = ?").bind(next.category, id));
      // Becoming a smoothie: give the stamps those purchases should have earned,
      // one adjustment per sale and tied to it, so voiding that sale later takes
      // them back like any other. Stamps already given are never taken away.
      if (loyaltyEnabled(c.env) && next.category === "smoothie" && b.grantStamps !== false) {
        // Runs before the relabel in the same batch; MISSING_STAMPS counts this product either way.
        stmts.splice(stmts.length - 1, 0,
          db.prepare(
            `INSERT INTO stamp_events (id, user_id, qty, kind, staff_id, sale_id, note, created_at)
             SELECT lower(hex(randomblob(16))), customer_id, missing, 'adjust', ?2, sale_id, ?3, ?4 FROM (${MISSING_STAMPS}) WHERE missing > 0`,
          ).bind(id, user.id, `Sellos de ${next.name}: se registró como otro tipo`, at),
        );
        const n = await db.prepare(`SELECT COALESCE(SUM(missing), 0) AS n FROM (${MISSING_STAMPS}) WHERE missing > 0`).bind(id).first<{ n: number }>();
        stampsGranted = n?.n ?? 0;
      }
    }
    await db.batch(stmts);
    return c.json({ product: productView((await loadProduct(c, id))!), stampsGranted });
  });

  // Restock (+n) or count correction (±n, with a note). Never an overwrite.
  app.post("/staff/catalog/:id/stock", requireRole("staff"), async (c) => {
    const id = c.req.param("id");
    const b = await c.req.json<{ movementId?: string; qty?: number; kind?: string; note?: string }>();
    if (!isEventId(b.movementId)) return c.json({ error: "invalid_event_id" }, 400);
    if (b.kind !== "restock" && b.kind !== "adjust") return c.json({ error: "invalid_kind" }, 400);
    if (!Number.isInteger(b.qty) || b.qty === 0 || Math.abs(b.qty!) > 10_000) return c.json({ error: "invalid_qty" }, 400);
    if (b.kind === "restock" && b.qty! < 0) return c.json({ error: "invalid_qty" }, 400);
    if (b.kind === "adjust" && !b.note?.trim()) return c.json({ error: "note_required" }, 400);
    const product = await c.env.DB.prepare("SELECT track_stock FROM products WHERE id = ?").bind(id).first<{ track_stock: number }>();
    if (!product) return c.json({ error: "product_not_found" }, 404);
    if (!product.track_stock) return c.json({ error: "stock_not_tracked" }, 400);
    await c.env.DB.prepare(
      "INSERT OR IGNORE INTO inventory_movements (id, product_id, qty, kind, staff_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(b.movementId, id, b.qty, b.kind, c.get("user").id, b.note?.trim() || null, now())
      .run();
    return c.json({ product: productView((await loadProduct(c, id))!) });
  });

  // Product page: sales over time, stock ledger with running balance, and change history.
  app.get("/staff/catalog/:id", requireRole("staff"), async (c) => {
    const id = c.req.param("id");
    const product = await loadProduct(c, id);
    if (!product) return c.json({ error: "product_not_found" }, 404);
    const off = tz(c.env);
    const today = localToday(c.env);
    const db = c.env.DB;
    const live = "s.voided_at IS NULL AND i.product_id = ?";
    const [stats, byDay, moves, changes, sold] = await db.batch([
      db.prepare(`SELECT
          COALESCE(SUM(CASE WHEN date(s.created_at, '${off}') > date('${today}', '-7 days') THEN i.qty END), 0) AS units7,
          COALESCE(SUM(CASE WHEN date(s.created_at, '${off}') > date('${today}', '-30 days') THEN i.qty END), 0) AS units30,
          COALESCE(SUM(CASE WHEN date(s.created_at, '${off}') > date('${today}', '-30 days') THEN i.qty * i.unit_price_cents END), 0) AS revenue30,
          COALESCE(SUM(i.qty), 0) AS unitsAll, COALESCE(SUM(i.qty * i.unit_price_cents), 0) AS revenueAll,
          MAX(s.created_at) AS lastSaleAt
        FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${live}`).bind(id),
      db.prepare(`SELECT date(s.created_at, '${off}') AS day, SUM(i.qty) AS units
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE ${live} AND date(s.created_at, '${off}') > date('${today}', '-30 days') GROUP BY day`).bind(id),
      db.prepare(`SELECT * FROM (
          SELECT m.id, m.qty, m.kind, m.note, m.sale_id AS saleId, m.created_at AS createdAt,
                 COALESCE(u.first_name, u.email) AS staffName,
                 SUM(m.qty) OVER (ORDER BY m.created_at, m.rowid) AS stockAfter
          FROM inventory_movements m JOIN users u ON u.id = m.staff_id WHERE m.product_id = ?
        ) ORDER BY createdAt DESC LIMIT 200`).bind(id),
      db.prepare(`SELECT pc.id, pc.field, pc.old_value AS oldValue, pc.new_value AS newValue, pc.created_at AS createdAt,
                         COALESCE(u.first_name, u.email) AS staffName
                  FROM product_changes pc JOIN users u ON u.id = pc.staff_id
                  WHERE pc.product_id = ? ORDER BY pc.created_at DESC LIMIT 100`).bind(id),
      db.prepare(`SELECT EXISTS (SELECT 1 FROM sale_items WHERE product_id = ?1) AS any,
          (SELECT COALESCE(SUM(missing), 0) FROM (${MISSING_STAMPS}) WHERE missing > 0) AS memberUnits,
          (SELECT COUNT(DISTINCT customer_id) FROM (${MISSING_STAMPS}) WHERE missing > 0) AS members`).bind(id),
    ]);
    const s = stats.results[0] as Record<string, number | string | null>;
    const perDay = (s.units30 as number) / 30;
    const map = new Map((byDay.results as { day: string; units: number }[]).map((d) => [d.day, d.units]));
    const end = Date.parse(`${today}T00:00:00Z`);
    return c.json({
      product: productView(product),
      // Once sold, only an admin can fix the type (past lines are relabeled too).
      everSold: (sold.results[0] as { any: number }).any === 1,
      // Card-holders who bought it: the stamps they would get if it became a smoothie.
      soldToMembers: { units: (sold.results[0] as { memberUnits: number }).memberUnits, customers: (sold.results[0] as { members: number }).members },
      stats: {
        units7: s.units7,
        units30: s.units30,
        revenue30Cents: s.revenue30,
        unitsAll: s.unitsAll,
        revenueAllCents: s.revenueAll,
        lastSaleAt: s.lastSaleAt,
        // At the last 30 days' pace; null when it has not sold.
        daysOfStock: product.track_stock && perDay > 0 ? Math.floor((product.stock ?? 0) / perDay) : null,
      },
      byDay: Array.from({ length: 30 }, (_, i) => {
        const day = new Date(end - (29 - i) * 86_400_000).toISOString().slice(0, 10);
        return { day, units: map.get(day) ?? 0 };
      }),
      movements: moves.results,
      changes: changes.results,
    });
  });
}
