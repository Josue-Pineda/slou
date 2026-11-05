import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { isDate } from "./util";
import { now } from "./db";

// Drafts cannot affect checkout or charge a customer before commercial activation is defined.
export interface CouponDraft { id: string; code: string; discountPercent: number; startsOn: string; endsOn: string; productIds: string[]; usageLimit: number; enabled: false }
export function registerCommerceRoutes(app: Hono<AppEnv>) {
  app.get("/admin/commerce", requireRole("admin"), async (c) => {
    const [r, products] = await Promise.all([
      c.env.DB.prepare("SELECT value FROM studio_settings WHERE key = 'commerce_drafts'").first<{value: string}>(),
      c.env.DB.prepare("SELECT id, name FROM products WHERE package_days IS NOT NULL ORDER BY name").all(),
    ]);
    return c.json({ ...(r ? JSON.parse(r.value) : { coupons: [], penalties: { enabled: false, lateCancelCents: 0, noShowCents: 0, exceptions: "" } }), products: products.results });
  });
  app.put("/admin/commerce", requireRole("admin"), async (c) => {
    const b = await c.req.json<{coupons: CouponDraft[]; penalties: {enabled: boolean; lateCancelCents: number; noShowCents: number; exceptions: string}}>();
    const p = b.penalties;
    if (!p || p.enabled !== false || ![p.lateCancelCents, p.noShowCents].every((n) => Number.isInteger(n) && n >= 0 && n <= 10000000) || typeof p.exceptions !== "string" || p.exceptions.length > 2000 || !Array.isArray(b.coupons) || b.coupons.length > 100) return c.json({error:"invalid_setting"},400);
    const ids = new Set<string>(), codes = new Set<string>();
    for (const x of b.coupons) {
      if (!x || x.enabled !== false || typeof x.id !== "string" || !x.id || ids.has(x.id) || typeof x.code !== "string" || !/^[A-Z0-9_-]{2,40}$/.test(x.code) || codes.has(x.code) || !Number.isInteger(x.discountPercent) || x.discountPercent < 1 || x.discountPercent > 100 || !isDate(x.startsOn) || !isDate(x.endsOn) || x.startsOn > x.endsOn || !Number.isInteger(x.usageLimit) || x.usageLimit < 1 || x.usageLimit > 100000 || !Array.isArray(x.productIds) || !x.productIds.length || x.productIds.some((id) => typeof id !== "string")) return c.json({error:"invalid_setting"},400);
      ids.add(x.id); codes.add(x.code);
      const found = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM products WHERE package_days IS NOT NULL AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(x.productIds)).first<{n:number}>();
      if (found?.n !== new Set(x.productIds).size) return c.json({error:"invalid_product"},400);
    }
    const value = JSON.stringify({ coupons: b.coupons, penalties: p });
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO studio_settings (key,value) VALUES ('commerce_drafts',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(value),
      c.env.DB.prepare("INSERT INTO commerce_changes (id, staff_id, value, created_at) VALUES (?,?,?,?)").bind(crypto.randomUUID(),c.get("user").id,value,now()),
    ]);
    return c.json({ok:true});
  });
}
