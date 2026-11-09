import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { groupOf, PRODUCT_SELECT, productView, type ProductRow } from "./products";
import { localToday, tz } from "./util";

const PERIODS = [7, 30, 90] as const;
const MAX_DAYS = 366;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const METHODS = ["cash", "card", "stripe", "free"] as const;
// Smoothies left the menu on 2026-10-29. Old smoothie sales still count (the
// totals must match Finanzas, which sums every sale), but they are folded into
// "other" so no card, chart, filter or category names them any more.
const CAT = "(CASE WHEN i.category = 'smoothie' THEN 'other' ELSE i.category END)";
// "drinks" is the API's old name for "other"; "smoothie" is accepted from old clients and means "other".
const CATEGORY_PARAM: Record<string, "merch" | "other"> = { shop: "merch", merch: "merch", drinks: "other", other: "other", smoothie: "other" };

function daysBetween(from: string, to: string) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - a) / 86_400_000) + 1;
  return Array.from({ length: n }, (_, i) => new Date(a + i * 86_400_000).toISOString().slice(0, 10));
}
const shiftDay = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);

// The window: ?from&to (inclusive), or ?month=YYYY-MM, or ?days=7|30|90 back from today.
function windowOf(q: (k: string) => string | undefined, today: string) {
  const month = q("month");
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const first = `${month}-01`;
    const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10);
    return { from: first, to: last < today ? last : today };
  }
  let from = q("from");
  let to = q("to");
  if (from && ISO_DAY.test(from) && !Number.isNaN(Date.parse(from))) {
    if (!to || !ISO_DAY.test(to) || Number.isNaN(Date.parse(to)) || to > today) to = today;
    if (from > to) [from, to] = [to, from];
    if (daysBetween(from, to).length > MAX_DAYS) from = shiftDay(to, -(MAX_DAYS - 1));
    return { from, to };
  }
  const days = PERIODS.find((p) => String(p) === q("days")) ?? 30;
  return { from: shiftDay(today, -(days - 1)), to: today };
}

// Product-level reports for reception. No customer data here: that stays admin-only.
// Payment method and who sold are admin-only too, as filters and as breakdowns.
export function registerReportRoutes(app: Hono<AppEnv>) {
  app.get("/staff/reports", requireRole("staff"), async (c) => {
    const isAdmin = c.get("user").role === "admin";
    const q = (k: string) => c.req.query(k) || undefined;
    const off = tz(c.env);
    const today = localToday(c.env);
    const { from, to } = windowOf(q, today);
    const range = daysBetween(from, to);
    const db = c.env.DB;

    // Sale-level filters (method, channel, seller) and item-level ones (category, product).
    const category = CATEGORY_PARAM[q("category") ?? q("scope") ?? ""] ?? null;
    const product = q("product") ?? null;
    const channel = q("channel") === "online" || q("channel") === "desk" ? q("channel")! : null;
    const method = isAdmin && (METHODS as readonly string[]).includes(q("method") ?? "") ? q("method")! : null;
    const seller = isAdmin ? q("seller") ?? null : null;

    const base = `s.voided_at IS NULL AND date(s.created_at, '${off}') BETWEEN ?1 AND ?2`;
    const saleWhere = `${base}
      AND (?3 IS NULL OR s.payment_method = ?3)
      AND (?4 IS NULL OR s.staff_id = ?4)
      AND (?5 IS NULL OR (?5 = 'online') = (s.payment_method = 'stripe'))`;
    const itemWhere = `${saleWhere} AND (?6 IS NULL OR ${CAT} = ?6) AND (?7 IS NULL OR i.product_id = ?7)`;
    const args = [from, to, method, seller, channel, category, product];
    const FROM = "FROM sale_items i JOIN sales s ON s.id = i.sale_id";

    const [kpi, byDay, byProduct, byMethod, byHour, bySeller, products, sellers] = await db.batch([
      db.prepare(`SELECT
          COALESCE(SUM(CASE WHEN ${CAT} = 'merch' THEN i.qty END), 0) AS shopUnits,
          COALESCE(SUM(CASE WHEN ${CAT} = 'merch' THEN i.qty * i.unit_price_cents END), 0) AS shopRevenue,
          COALESCE(SUM(CASE WHEN ${CAT} = 'other' THEN i.qty END), 0) AS drinkUnits,
          COALESCE(SUM(CASE WHEN ${CAT} = 'other' THEN i.qty * i.unit_price_cents END), 0) AS drinkRevenue,
          COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.qty * (i.unit_price_cents - i.unit_cost_cents) END), 0) AS margin,
          COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.qty * i.unit_price_cents END), 0) AS revenueWithCost,
          COUNT(DISTINCT s.id) AS tickets
        ${FROM} WHERE ${itemWhere} AND i.is_reward = 0`).bind(...args),
      db.prepare(`SELECT date(s.created_at, '${off}') AS day,
          COALESCE(SUM(CASE WHEN ${CAT} = 'merch' THEN i.qty * i.unit_price_cents END), 0) AS shop,
          COALESCE(SUM(CASE WHEN ${CAT} = 'other' THEN i.qty * i.unit_price_cents END), 0) AS drinks,
          COALESCE(SUM(CASE WHEN ${CAT} = 'merch' THEN i.qty END), 0) AS shopUnits,
          COALESCE(SUM(CASE WHEN ${CAT} = 'other' THEN i.qty END), 0) AS drinkUnits
        ${FROM} WHERE ${itemWhere} GROUP BY day`).bind(...args),
      // Retired smoothies collapse into a single "Otros" row instead of one row per old flavor.
      db.prepare(`SELECT CASE WHEN i.category = 'smoothie' THEN NULL ELSE i.product_id END AS id,
          CASE WHEN i.category = 'smoothie' THEN 'Otros' ELSE MAX(i.name) END AS name, ${CAT} AS category,
          CASE WHEN i.category = 'smoothie' THEN 'Otros' ELSE MAX(p.group_name) END AS group_name,
          SUM(i.qty) AS units, SUM(i.qty * i.unit_price_cents) AS revenue,
          SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.qty * (i.unit_price_cents - i.unit_cost_cents) END) AS margin,
          SUM(CASE WHEN i.is_reward = 1 THEN i.qty ELSE 0 END) AS rewards
        ${FROM} JOIN products p ON p.id = i.product_id
        WHERE ${itemWhere} GROUP BY CASE WHEN i.category = 'smoothie' THEN '~' ELSE i.product_id END ORDER BY revenue DESC, units DESC`).bind(...args),
      db.prepare(`SELECT s.payment_method AS method, COUNT(DISTINCT s.id) AS tickets, SUM(i.qty * i.unit_price_cents) AS revenue
        ${FROM} WHERE ${itemWhere} GROUP BY s.payment_method`).bind(...args),
      db.prepare(`SELECT CAST(strftime('%H', s.created_at, '${off}') AS INTEGER) AS hour, COUNT(DISTINCT s.id) AS qty
        ${FROM} WHERE ${itemWhere} GROUP BY hour`).bind(...args),
      db.prepare(`SELECT s.staff_id AS id, COALESCE(NULLIF(TRIM(COALESCE(MAX(u.first_name), '') || ' ' || COALESCE(MAX(u.last_name), '')), ''), MAX(u.email)) AS name, COUNT(DISTINCT s.id) AS tickets, SUM(i.qty * i.unit_price_cents) AS revenue
        ${FROM} LEFT JOIN users u ON u.id = s.staff_id WHERE ${itemWhere} AND s.payment_method <> 'stripe'
        GROUP BY s.staff_id ORDER BY revenue DESC`).bind(...args),
      // Filter options: what was sold in the window, whatever the other filters say.
      db.prepare(`SELECT i.product_id AS id, MAX(i.name) AS name, ${CAT} AS category, SUM(i.qty) AS units
        ${FROM} WHERE ${base} AND i.category <> 'smoothie' GROUP BY i.product_id ORDER BY name`).bind(from, to),
      db.prepare(`SELECT s.staff_id AS id, COALESCE(NULLIF(TRIM(COALESCE(MAX(u.first_name), '') || ' ' || COALESCE(MAX(u.last_name), '')), ''), MAX(u.email)) AS name
        FROM sales s LEFT JOIN users u ON u.id = s.staff_id WHERE ${base} AND s.payment_method <> 'stripe'
        GROUP BY s.staff_id ORDER BY name`).bind(from, to),
    ]);

    type R = Record<string, number>;
    const k = kpi.results[0] as R;
    type Day = { day: string; shop: number; drinks: number; shopUnits: number; drinkUnits: number };
    const dayMap = new Map((byDay.results as Day[]).map((d) => [d.day, d]));
    const productRows = (byProduct.results as { id: string | null; name: string; category: ProductRow["category"]; group_name: string | null; units: number; revenue: number; margin: number | null; rewards: number }[]).map((p) => ({
      id: p.id, name: p.name, category: p.category, group: groupOf(p), units: p.units, revenueCents: p.revenue, marginCents: p.margin, rewards: p.rewards,
    }));
    const groups = new Map<string, { group: string; units: number; revenueCents: number }>();
    for (const p of productRows) {
      const g = groups.get(p.group) ?? { group: p.group, units: 0, revenueCents: 0 };
      g.units += p.units;
      g.revenueCents += p.revenueCents;
      groups.set(p.group, g);
    }
    const revenue = k.shopRevenue + k.drinkRevenue;
    const hours = new Map((byHour.results as { hour: number; qty: number }[]).map((h) => [h.hour, h.qty]));
    return c.json({
      days: range.length,
      from,
      to,
      filters: { category: category === "merch" ? "shop" : category === "other" ? "drinks" : null, product, channel, method, seller },
      options: {
        products: (products.results as { id: string; name: string; category: string; units: number }[]).map((p) => ({ id: p.id, name: p.name, category: p.category === "merch" ? "shop" : "drinks" })),
        sellers: isAdmin ? (sellers.results as { id: string; name: string | null }[]).map((s) => ({ id: s.id, name: s.name ?? "Sin nombre" })) : [],
      },
      kpis: {
        // Kept for older app builds; smoothies now count as "other".
        smoothieUnits: 0,
        smoothieRevenueCents: 0,
        shopUnits: k.shopUnits,
        shopRevenueCents: k.shopRevenue,
        drinkUnits: k.drinkUnits,
        drinkRevenueCents: k.drinkRevenue,
        revenueCents: revenue,
        tickets: k.tickets,
        marginCents: k.margin,
        // Share of revenue whose cost is known, so a margin on partial data is read as such.
        marginCoveragePct: revenue ? Math.round((k.revenueWithCost / revenue) * 100) : 0,
      },
      byDay: range.map((day) => {
        const d = dayMap.get(day);
        return { day, smoothieCents: 0, shopCents: d?.shop ?? 0, drinkCents: d?.drinks ?? 0, shopUnits: d?.shopUnits ?? 0, drinkUnits: d?.drinkUnits ?? 0 };
      }),
      byGroup: [...groups.values()].sort((a, b) => b.revenueCents - a.revenueCents),
      byProduct: productRows,
      byHour: Array.from({ length: 24 }, (_, h) => ({ hour: h, qty: hours.get(h) ?? 0 })).filter((h) => h.hour >= 6 && h.hour <= 22),
      byMethod: isAdmin ? (byMethod.results as { method: string; tickets: number; revenue: number }[]).map((m) => ({ method: m.method, tickets: m.tickets, revenueCents: m.revenue })) : [],
      bySeller: isAdmin ? (bySeller.results as { id: string; name: string | null; tickets: number; revenue: number }[]).map((s) => ({ id: s.id, name: s.name ?? "Sin nombre", tickets: s.tickets, revenueCents: s.revenue })) : [],
    });
  });

  app.get("/staff/inventory", requireRole("staff"), async (c) => {
    const off = tz(c.env);
    const today = localToday(c.env);
    const db = c.env.DB;
    const { results } = await db.prepare(`
      SELECT q.*,
        (SELECT COALESCE(SUM(i.qty), 0) FROM sale_items i JOIN sales s ON s.id = i.sale_id
          WHERE i.product_id = q.id AND s.voided_at IS NULL AND date(s.created_at, '${off}') > date('${today}', '-30 days')) AS sold30,
        (SELECT MAX(m.created_at) FROM inventory_movements m WHERE m.product_id = q.id AND m.kind = 'restock') AS lastRestockAt
      FROM (${PRODUCT_SELECT} WHERE p.track_stock = 1) q
      ORDER BY q.active DESC, q.stock ASC, q.name`).all<ProductRow & { sold30: number; lastRestockAt: string | null }>();
    const items = results
      .filter((p) => p.active === 1 || (p.stock ?? 0) !== 0)
      .map((p) => {
        const perDay = p.sold30 / 30;
        return {
          ...productView(p),
          sold30: p.sold30,
          lastRestockAt: p.lastRestockAt,
          daysOfStock: perDay > 0 ? Math.floor(Math.max(0, p.stock ?? 0) / perDay) : null,
          status: (p.stock ?? 0) <= 0 ? "out" : (p.stock ?? 0) <= 3 ? "low" : "ok",
        };
      });
    const onHand = items.reduce((n, p) => n + Math.max(0, p.stock ?? 0), 0);
    return c.json({
      items,
      totals: {
        units: onHand,
        valueAtPriceCents: items.reduce((n, p) => n + Math.max(0, p.stock ?? 0) * p.priceCents, 0),
        valueAtCostCents: items.reduce((n, p) => n + Math.max(0, p.stock ?? 0) * (p.costCents ?? 0), 0),
        withoutCost: items.filter((p) => p.costCents == null && (p.stock ?? 0) > 0).length,
        low: items.filter((p) => p.status === "low").length,
        out: items.filter((p) => p.status === "out").length,
      },
    });
  });
}
