import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { groupOf, PRODUCT_SELECT, productView, type ProductRow } from "./products";
import { localToday, tz } from "./util";

const PERIODS = [7, 30, 90] as const;
const SCOPES: Record<string, string> = { all: "", smoothie: "AND i.category = 'smoothie'", shop: "AND i.category = 'merch'", drinks: "AND i.category = 'other'" };

function lastDays(today: string, n: number) {
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

// Product-level reports for reception. No customer data here: that stays admin-only.
export function registerReportRoutes(app: Hono<AppEnv>) {
  app.get("/staff/reports", requireRole("staff"), async (c) => {
    const days = PERIODS.find((p) => String(p) === c.req.query("days")) ?? 30;
    const scope = SCOPES[c.req.query("scope") ?? "all"] ?? "";
    const off = tz(c.env);
    const today = localToday(c.env);
    const range = lastDays(today, days);
    const db = c.env.DB;
    const live = `s.voided_at IS NULL AND date(s.created_at, '${off}') >= '${range[0]}' ${scope}`;

    const [kpi, byDay, byProduct] = await db.batch([
      db.prepare(`SELECT
          COALESCE(SUM(CASE WHEN i.category = 'smoothie' THEN i.qty END), 0) AS smoothieUnits,
          COALESCE(SUM(CASE WHEN i.category = 'smoothie' THEN i.qty * i.unit_price_cents END), 0) AS smoothieRevenue,
          COALESCE(SUM(CASE WHEN i.category = 'merch' THEN i.qty END), 0) AS shopUnits,
          COALESCE(SUM(CASE WHEN i.category = 'merch' THEN i.qty * i.unit_price_cents END), 0) AS shopRevenue,
          COALESCE(SUM(CASE WHEN i.category = 'other' THEN i.qty END), 0) AS drinkUnits,
          COALESCE(SUM(CASE WHEN i.category = 'other' THEN i.qty * i.unit_price_cents END), 0) AS drinkRevenue,
          COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.qty * (i.unit_price_cents - i.unit_cost_cents) END), 0) AS margin,
          COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.qty * i.unit_price_cents END), 0) AS revenueWithCost,
          COUNT(DISTINCT s.id) AS tickets
        FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${live} AND i.is_reward = 0`),
      db.prepare(`SELECT date(s.created_at, '${off}') AS day,
          COALESCE(SUM(CASE WHEN i.category = 'smoothie' THEN i.qty * i.unit_price_cents END), 0) AS smoothie,
          COALESCE(SUM(CASE WHEN i.category = 'merch' THEN i.qty * i.unit_price_cents END), 0) AS shop,
          COALESCE(SUM(CASE WHEN i.category = 'other' THEN i.qty * i.unit_price_cents END), 0) AS drinks
        FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${live} GROUP BY day`),
      db.prepare(`SELECT i.product_id AS id, MAX(i.name) AS name, MAX(i.category) AS category,
          p.group_name, SUM(i.qty) AS units, SUM(i.qty * i.unit_price_cents) AS revenue,
          SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.qty * (i.unit_price_cents - i.unit_cost_cents) END) AS margin,
          SUM(CASE WHEN i.is_reward = 1 THEN i.qty ELSE 0 END) AS rewards
        FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id
        WHERE ${live} GROUP BY i.product_id ORDER BY revenue DESC, units DESC`),
    ]);

    type R = Record<string, number>;
    const k = kpi.results[0] as R;
    const dayMap = new Map((byDay.results as { day: string; smoothie: number; shop: number; drinks: number }[]).map((d) => [d.day, d]));
    const products = (byProduct.results as { id: string; name: string; category: ProductRow["category"]; group_name: string | null; units: number; revenue: number; margin: number | null; rewards: number }[]).map((p) => ({
      id: p.id, name: p.name, category: p.category, group: groupOf(p), units: p.units, revenueCents: p.revenue, marginCents: p.margin, rewards: p.rewards,
    }));
    const groups = new Map<string, { group: string; units: number; revenueCents: number }>();
    for (const p of products) {
      const g = groups.get(p.group) ?? { group: p.group, units: 0, revenueCents: 0 };
      g.units += p.units;
      g.revenueCents += p.revenueCents;
      groups.set(p.group, g);
    }
    const revenue = k.smoothieRevenue + k.shopRevenue + k.drinkRevenue;
    return c.json({
      days,
      from: range[0],
      to: today,
      kpis: {
        smoothieUnits: k.smoothieUnits,
        smoothieRevenueCents: k.smoothieRevenue,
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
      byDay: range.map((day) => ({ day, smoothieCents: dayMap.get(day)?.smoothie ?? 0, shopCents: dayMap.get(day)?.shop ?? 0, drinkCents: dayMap.get(day)?.drinks ?? 0 })),
      byGroup: [...groups.values()].sort((a, b) => b.revenueCents - a.revenueCents),
      byProduct: products,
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
