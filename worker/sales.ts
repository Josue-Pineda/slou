import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { balanceOf, customerByPublicId, now } from "./db";
import { memberView } from "./members";
import { PRODUCT_SELECT, type ProductRow } from "./products";
import { isEventId, loyaltyEnabled, STAMPS_PER_REWARD } from "./rules";
import { isDate, localToday, offsetHours, tz } from "./util";

const MAX_LINES = 20;
const MAX_QTY = 50;
// Reception can undo its own mistakes right away; later corrections go through admin.
const STAFF_VOID_MINUTES = 30;

interface SaleRow {
  id: string;
  customer_id: string | null;
  staff_id: string;
  payment_method: "card" | "cash" | "free" | "stripe"; // stripe: bought online, staff_id = the customer
  total_cents: number;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
  customer_name: string | null;
  staff_name: string | null;
  items: string | null;
  edits: number;
}

const SALE_SELECT = `
  SELECT s.id, s.customer_id, s.staff_id, s.payment_method, s.total_cents, s.created_at, s.voided_at, s.void_reason,
         TRIM(COALESCE(cu.first_name, '') || ' ' || COALESCE(cu.last_name, '')) AS customer_name,
         COALESCE(st.first_name, st.email) AS staff_name,
         (SELECT json_group_array(json_object('name', i.name, 'qty', i.qty, 'category', i.category,
                   'unitPriceCents', i.unit_price_cents, 'isReward', i.is_reward))
            FROM sale_items i WHERE i.sale_id = s.id) AS items,
         (SELECT COUNT(*) FROM sale_changes x WHERE x.sale_id = s.id) AS edits
  FROM sales s
  LEFT JOIN users cu ON cu.id = s.customer_id
  JOIN users st ON st.id = s.staff_id`;

export const saleView = (s: SaleRow) => ({
  id: s.id,
  customerId: s.customer_id,
  customerName: s.customer_name || null,
  staffName: s.payment_method === "stripe" ? "En línea" : s.staff_name,
  paymentMethod: s.payment_method,
  totalCents: s.total_cents,
  createdAt: s.created_at,
  voidedAt: s.voided_at,
  voidReason: s.void_reason,
  edited: s.edits > 0,
  items: (s.items ? JSON.parse(s.items) : []).map((i: { isReward: number }) => ({ ...i, isReward: i.isReward === 1 })),
});

async function loadSale(env: Env, id: string) {
  const row = await env.DB.prepare(`${SALE_SELECT} WHERE s.id = ?`).bind(id).first<SaleRow>();
  return row ? saleView(row) : null;
}

export function registerSaleRoutes(app: Hono<AppEnv>) {
  app.post("/staff/sales", requireRole("staff"), async (c) => {
    const staff = c.get("user");
    const b = await c.req.json<{
      saleId?: string;
      customerPublicId?: string | null;
      items?: { productId?: string; qty?: number }[];
      rewardProductId?: string | null;
      paymentMethod?: string;
    }>();
    if (b.rewardProductId && !loyaltyEnabled(c.env)) return c.json({ error: "loyalty_paused" }, 409);
    if (!isEventId(b.saleId)) return c.json({ error: "invalid_event_id" }, 400);

    // A retry after a dropped connection returns the sale already recorded.
    const existing = await loadSale(c.env, b.saleId);
    if (existing) {
      const customer = existing.customerId ? await c.env.DB.prepare("SELECT public_id FROM users WHERE id = ?").bind(existing.customerId).first<{ public_id: string }>() : null;
      const m = customer ? await customerByPublicId(c.env, customer.public_id) : null;
      return c.json({ duplicate: true, sale: existing, member: m ? await memberView(c.env, m) : null });
    }

    // Merge repeated lines and validate quantities.
    const qtyById = new Map<string, number>();
    for (const it of b.items ?? []) {
      if (typeof it.productId !== "string" || !Number.isInteger(it.qty) || it.qty! < 1 || it.qty! > MAX_QTY) {
        return c.json({ error: "invalid_items" }, 400);
      }
      qtyById.set(it.productId, (qtyById.get(it.productId) ?? 0) + it.qty!);
    }
    const rewardId = b.rewardProductId || null;
    if (qtyById.size > MAX_LINES) return c.json({ error: "invalid_items" }, 400);
    if (qtyById.size === 0 && !rewardId) return c.json({ error: "empty_sale" }, 400);

    const ids = [...new Set([...qtyById.keys(), ...(rewardId ? [rewardId] : [])])];
    const { results: products } = await c.env.DB.prepare(
      `${PRODUCT_SELECT} WHERE p.active = 1 AND p.id IN (${ids.map(() => "?").join(",")})`,
    )
      .bind(...ids)
      .all<ProductRow>();
    const byId = new Map(products.map((p) => [p.id, p]));
    if (ids.some((id) => !byId.has(id))) return c.json({ error: "invalid_product" }, 400);

    const customer = b.customerPublicId ? await customerByPublicId(c.env, b.customerPublicId) : null;
    if (b.customerPublicId && !customer) return c.json({ error: "member_not_found" }, 404);

    const stamps = customer && loyaltyEnabled(c.env)
      ? [...qtyById].reduce((n, [id, q]) => n + (byId.get(id)!.earns_stamp ? q : 0), 0)
      : 0;
    if (customer && customer.email === staff.email && (stamps > 0 || rewardId)) {
      return c.json({ error: "cannot_stamp_self" }, 403);
    }
    // A class package belongs to someone: it lands in her profile.
    if (!customer && [...qtyById.keys()].some((id) => byId.get(id)!.package_days)) return c.json({ error: "package_needs_customer" }, 400);
    if (rewardId) {
      if (!customer) return c.json({ error: "reward_needs_customer" }, 400);
      if (!byId.get(rewardId)!.earns_stamp) return c.json({ error: "reward_must_be_smoothie" }, 400);
      if ((await balanceOf(c.env, customer.id)) < STAMPS_PER_REWARD) return c.json({ error: "not_enough_stamps" }, 409);
    }

    const total = [...qtyById].reduce((n, [id, q]) => n + byId.get(id)!.price_cents * q, 0);
    let payment = b.paymentMethod;
    if (total === 0) payment = "free";
    else if (payment !== "card" && payment !== "cash") return c.json({ error: "payment_required" }, 400);

    const at = now();
    const db = c.env.DB;
    const stmts = [
      db.prepare("INSERT INTO sales (id, customer_id, staff_id, payment_method, total_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(b.saleId, customer?.id ?? null, staff.id, payment, total, at),
    ];
    for (const [id, q] of qtyById) {
      const p = byId.get(id)!;
      stmts.push(
        db.prepare("INSERT INTO sale_items (id, sale_id, product_id, name, category, unit_price_cents, unit_cost_cents, qty) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), b.saleId, id, p.name, p.category, p.price_cents, p.cost_cents, q),
      );
      if (p.package_days) {
        const today = localToday(c.env);
        const expires = new Date(Date.parse(`${today}T00:00:00Z`) + (p.package_days - 1) * 86_400_000).toISOString().slice(0, 10);
        for (let n = 0; n < q; n++) {
          stmts.push(
            db.prepare("INSERT INTO client_packages (id, user_id, source, name, credits_total, purchased_on, expires_on, sale_id, created_at, product_id, booking_rules) VALUES (?, ?, 'slou', ?, ?, ?, ?, ?, ?, ?, ?)")
              .bind(crypto.randomUUID(), customer!.id, p.name, p.package_credits, today, expires, b.saleId, at, p.id, p.booking_rules),
          );
        }
      }
      if (p.track_stock) {
        stmts.push(
          db.prepare("INSERT INTO inventory_movements (id, product_id, qty, kind, sale_id, staff_id, created_at) VALUES (?, ?, ?, 'sale', ?, ?, ?)")
            .bind(crypto.randomUUID(), id, -q, b.saleId, staff.id, at),
        );
      }
    }
    if (rewardId) {
      const p = byId.get(rewardId)!;
      stmts.push(
        db.prepare("INSERT INTO sale_items (id, sale_id, product_id, name, category, unit_price_cents, qty, is_reward) VALUES (?, ?, ?, ?, ?, 0, 1, 1)")
          .bind(crypto.randomUUID(), b.saleId, rewardId, p.name, p.category),
        db.prepare("INSERT INTO stamp_events (id, user_id, qty, kind, staff_id, sale_id, created_at) VALUES (?, ?, ?, 'redeem', ?, ?, ?)")
          .bind(crypto.randomUUID(), customer!.id, -STAMPS_PER_REWARD, staff.id, b.saleId, at),
      );
    }
    if (customer && stamps > 0) {
      stmts.push(
        db.prepare("INSERT INTO stamp_events (id, user_id, qty, kind, staff_id, sale_id, created_at) VALUES (?, ?, ?, 'stamp', ?, ?, ?)")
          .bind(crypto.randomUUID(), customer.id, stamps, staff.id, b.saleId, at),
      );
    }
    try {
      await db.batch(stmts); // one transaction: the sale, its items, stock and stamps land together or not at all
    } catch (err) {
      if (String(err).includes("first_time_used")) return c.json({ error: "first_time_used" }, 409);
      const raced = await loadSale(c.env, b.saleId);
      if (!raced) throw err;
    }
    return c.json({
      duplicate: false,
      stampsAdded: stamps,
      sale: await loadSale(c.env, b.saleId),
      member: customer ? await memberView(c.env, customer) : null,
    });
  });

  // Day close: every sale of a local day and the totals by payment method.
  // Reception sees today; admin can open any day.
  app.get("/staff/sales", requireRole("staff"), async (c) => {
    const user = c.get("user");
    const today = localToday(c.env);
    const date = isDate(c.req.query("date")) ? c.req.query("date")! : today;
    if (date !== today && user.role !== "admin") return c.json({ error: "forbidden" }, 403);
    const { results } = await c.env.DB.prepare(
      `${SALE_SELECT} WHERE date(s.created_at, ?) = ? ORDER BY s.created_at DESC LIMIT 500`,
    )
      .bind(tz(c.env), date)
      .all<SaleRow>();
    const sales = results.map(saleView);
    const live = sales.filter((s) => !s.voidedAt);
    const sum = (m: string) => live.filter((s) => s.paymentMethod === m).reduce((n, s) => n + s.totalCents, 0);
    const units = (cat: string) =>
      live.flatMap((s) => s.items).filter((i: { category: string }) => i.category === cat).reduce((n: number, i: { qty: number }) => n + i.qty, 0);
    return c.json({
      date,
      sales,
      totals: {
        cashCents: sum("cash"),
        cardCents: sum("card"),
        totalCents: sum("cash") + sum("card"),
        // Paid online with Stripe: it reaches the bank on its own, not the cash drawer.
        onlineCents: sum("stripe"),
        salesCount: live.length,
        voidedCount: sales.length - live.length,
        smoothies: units("smoothie"),
        merch: units("merch"),
        drinks: units("other"),
      },
    });
  });

  app.post("/staff/sales/:id/void", requireRole("staff"), async (c) => {
    const user = c.get("user");
    const { reason } = await c.req.json<{ reason?: string }>();
    if (!reason?.trim()) return c.json({ error: "note_required" }, 400);
    const sale = await c.env.DB.prepare("SELECT id, customer_id, staff_id, payment_method, created_at, voided_at FROM sales WHERE id = ?")
      .bind(c.req.param("id"))
      .first<{ id: string; customer_id: string | null; staff_id: string; payment_method: string; created_at: string; voided_at: string | null }>();
    if (!sale) return c.json({ error: "sale_not_found" }, 404);
    if (sale.voided_at) return c.json({ error: "already_voided" }, 409);
    // Money paid online goes back through Stripe: /admin/sales/:id/refund.
    if (sale.payment_method === "stripe") return c.json({ error: "online_sale_refund" }, 409);
    if (user.role !== "admin") {
      const fresh = Date.now() - Date.parse(sale.created_at) < STAFF_VOID_MINUTES * 60_000;
      if (sale.staff_id !== user.id || !fresh) return c.json({ error: "void_needs_admin" }, 403);
    }

    const db = c.env.DB;
    const at = now();
    const stmts = [
      db.prepare("UPDATE sales SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ? AND voided_at IS NULL")
        .bind(at, user.id, reason.trim(), sale.id),
    ];
    // Undo the stamps (and any redeemed reward) this sale produced.
    if (sale.customer_id) {
      const net = await db.prepare("SELECT COALESCE(SUM(qty), 0) AS n FROM stamp_events WHERE sale_id = ?").bind(sale.id).first<{ n: number }>();
      if (net && net.n !== 0) {
        if ((await balanceOf(c.env, sale.customer_id)) - net.n < 0) return c.json({ error: "stamps_already_used" }, 409);
        stmts.push(
          db.prepare("INSERT INTO stamp_events (id, user_id, qty, kind, staff_id, sale_id, note, created_at) VALUES (?, ?, ?, 'adjust', ?, ?, ?, ?)")
            .bind(crypto.randomUUID(), sale.customer_id, -net.n, user.id, sale.id, `Venta cancelada: ${reason.trim()}`, at),
        );
      }
    }
    // Packages it sold go away with it, unless she already took classes with them.
    const used = await db.prepare(
      "SELECT 1 FROM client_packages p JOIN client_visits v ON v.package_id = p.id AND v.status = 'attended' WHERE p.sale_id = ? LIMIT 1",
    ).bind(sale.id).first();
    if (used) return c.json({ error: "package_already_used" }, 409);
    stmts.push(db.prepare("DELETE FROM client_packages WHERE sale_id = ?").bind(sale.id));
    // Put sold merch back on the shelf.
    const { results: moves } = await db.prepare("SELECT product_id, SUM(qty) AS qty FROM inventory_movements WHERE sale_id = ? GROUP BY product_id")
      .bind(sale.id)
      .all<{ product_id: string; qty: number }>();
    for (const m of moves) {
      if (m.qty !== 0) {
        stmts.push(
          db.prepare("INSERT INTO inventory_movements (id, product_id, qty, kind, sale_id, staff_id, note, created_at) VALUES (?, ?, ?, 'void', ?, ?, ?, ?)")
            .bind(crypto.randomUUID(), m.product_id, -m.qty, sale.id, user.id, reason.trim(), at),
        );
      }
    }
    await db.batch(stmts);
    return c.json({ sale: await loadSale(c.env, sale.id) });
  });

  // Admin correction of a recorded sale: when it happened (local date and time)
  // and how it was paid. Items, prices and customer are not edited here: those
  // change stamps and stock, so the path is void + record again.
  app.patch("/admin/sales/:id", requireRole("admin"), async (c) => {
    const user = c.get("user");
    const b = await c.req.json<{ date?: string; time?: string; paymentMethod?: string }>();
    const sale = await c.env.DB.prepare("SELECT id, created_at, payment_method, voided_at FROM sales WHERE id = ?")
      .bind(c.req.param("id"))
      .first<{ id: string; created_at: string; payment_method: string; voided_at: string | null }>();
    if (!sale) return c.json({ error: "sale_not_found" }, 404);
    if (sale.voided_at) return c.json({ error: "already_voided" }, 409);

    const shift = offsetHours(c.env) * 3_600_000;
    const local = new Date(Date.parse(sale.created_at) + shift).toISOString(); // studio wall clock, written as if UTC
    const date = b.date ?? local.slice(0, 10);
    const time = b.time ?? local.slice(11, 16);
    if (!isDate(date)) return c.json({ error: "invalid_date" }, 400);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return c.json({ error: "invalid_time" }, 400);
    // Keep the original seconds so two sales of the same minute keep their order.
    const at = new Date(Date.parse(`${date}T${time}:${local.slice(17)}`) - shift).toISOString();
    if (Date.parse(at) > Date.now()) return c.json({ error: "date_in_future" }, 400);

    let payment = sale.payment_method;
    if (b.paymentMethod !== undefined && b.paymentMethod !== payment) {
      if (sale.payment_method === "free") return c.json({ error: "free_sale_payment" }, 400);
      if (sale.payment_method === "stripe") return c.json({ error: "online_sale_payment" }, 400);
      if (b.paymentMethod !== "card" && b.paymentMethod !== "cash") return c.json({ error: "payment_required" }, 400);
      payment = b.paymentMethod;
    }

    const db = c.env.DB;
    const stamp = now();
    const stmts = [];
    const log = (field: string, from: string, to: string) =>
      db.prepare("INSERT INTO sale_changes (id, sale_id, field, old_value, new_value, staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), sale.id, field, from, to, user.id, stamp);
    if (at !== sale.created_at) {
      stmts.push(
        db.prepare("UPDATE sales SET created_at = ? WHERE id = ?").bind(at, sale.id),
        // The stamps and stock it moved happened "at the sale", so they move with it.
        db.prepare("UPDATE stamp_events SET created_at = ? WHERE sale_id = ? AND kind IN ('stamp', 'redeem')").bind(at, sale.id),
        db.prepare("UPDATE inventory_movements SET created_at = ? WHERE sale_id = ? AND kind = 'sale'").bind(at, sale.id),
        log("created_at", sale.created_at, at),
      );
    }
    if (payment !== sale.payment_method) {
      stmts.push(db.prepare("UPDATE sales SET payment_method = ? WHERE id = ?").bind(payment, sale.id), log("payment_method", sale.payment_method, payment));
    }
    if (stmts.length) await db.batch(stmts);
    return c.json({ sale: await loadSale(c.env, sale.id), date });
  });

  app.get("/admin/sales/:id/changes", requireRole("admin"), async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT x.field, x.old_value AS oldValue, x.new_value AS newValue, x.created_at AS createdAt, COALESCE(u.first_name, u.email) AS staffName
       FROM sale_changes x JOIN users u ON u.id = x.staff_id WHERE x.sale_id = ? ORDER BY x.created_at DESC`,
    ).bind(c.req.param("id")).all();
    return c.json({ changes: results });
  });
}

// The customer's own recent visits, for her card.
export async function customerHistory(env: Env, userId: string) {
  const { results } = await env.DB.prepare(`${SALE_SELECT} WHERE s.customer_id = ? AND s.voided_at IS NULL ORDER BY s.created_at DESC LIMIT 15`)
    .bind(userId)
    .all<SaleRow>();
  const total = await env.DB.prepare(
    `SELECT COALESCE(SUM(i.qty), 0) AS n FROM sale_items i JOIN sales s ON s.id = i.sale_id
     WHERE s.customer_id = ? AND s.voided_at IS NULL AND i.category = 'smoothie'`,
  )
    .bind(userId)
    .first<{ n: number }>();
  return {
    totalSmoothies: total?.n ?? 0,
    bookings: (await env.DB.prepare(
      `SELECT id, class_date AS date, class_time AS time, bed, status FROM bookings
       WHERE user_id = ? ORDER BY class_date DESC, class_time DESC LIMIT 100`,
    ).bind(userId).all()).results,
    visits: results.map((s) => {
      const v = saleView(s);
      return { id: v.id, createdAt: v.createdAt, items: v.items.map((i: { name: string; qty: number; isReward: boolean }) => ({ name: i.name, qty: i.qty, isReward: i.isReward })) };
    }),
  };
}

