import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";

export const TAKES_CREDIT = "('booked', 'attended', 'no_show', 'late_cancel')";

// Classes a package has used: attendance imported from Fitune, plus every app
// booking that holds or spent a credit. App attendance is mirrored into
// client_visits with source 'slou', so it is left out of the first count, and so
// is a Fitune visit whose class was brought over as a booking (counted there).
export const USED_SQL = (p = "p") => `(
  (SELECT COUNT(*) FROM client_visits v WHERE v.package_id = ${p}.id AND v.status = 'attended' AND v.source <> 'slou'
     AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.external_id = v.external_id))
  + (SELECT COUNT(*) FROM bookings b WHERE b.package_id = ${p}.id AND b.status IN ${TAKES_CREDIT}))`;

export interface PackageRules { weekdays?: number[]; startsAt?: string | null; endsAt?: string | null; dailyLimit?: number | null; firstPurchaseOnly?: boolean }
export function parseRules(raw: string): PackageRules { return JSON.parse(raw) as PackageRules; }
export function validRules(value: unknown): value is PackageRules {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as PackageRules;
  if (Object.keys(r).some((k) => !["weekdays", "startsAt", "endsAt", "dailyLimit", "firstPurchaseOnly"].includes(k))) return false;
  return (r.weekdays === undefined || (Array.isArray(r.weekdays) && r.weekdays.length > 0 && new Set(r.weekdays).size === r.weekdays.length && r.weekdays.every((n) => Number.isInteger(n) && n >= 1 && n <= 7)))
    && [r.startsAt, r.endsAt].every((t) => t == null || (typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))
    && !(r.startsAt && r.endsAt && r.startsAt >= r.endsAt)
    && (r.dailyLimit == null || (Number.isInteger(r.dailyLimit) && r.dailyLimit >= 1 && r.dailyLimit <= 20))
    && (r.firstPurchaseOnly === undefined || typeof r.firstPurchaseOnly === "boolean");
}
export function permitsTime(rules: PackageRules, date: string, time: string) {
  const weekday = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return (!rules.weekdays || rules.weekdays.includes(weekday)) && (!rules.startsAt || time >= rules.startsAt) && (!rules.endsAt || time <= rules.endsAt);
}
export function rulesLabel(r: PackageRules) {
  const days = ["", "lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
  return [r.weekdays?.map((d) => days[d]).join(", "), r.startsAt || r.endsAt ? `${r.startsAt ?? "00:00"}–${r.endsAt ?? "23:59"}` : null, r.dailyLimit ? `Máximo ${r.dailyLimit} clase(s) al día` : null, r.firstPurchaseOnly ? "Una compra inicial por clienta" : null].filter(Boolean).join(" · ");
}
export function rulesTags(r: PackageRules, daysValid: number | null): string[] {
  const days = ["", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const tags: string[] = [];
  if (daysValid) tags.push(`Vigencia ${daysValid} ${daysValid === 1 ? "día" : "días"}`);
  if (r.weekdays?.length) {
    const sorted = [...r.weekdays].sort((a, b) => a - b);
    const isMonFri = sorted.length === 5 && sorted[0] === 1 && sorted[4] === 5;
    tags.push(isMonFri ? "Lun–vie" : sorted.map((d) => days[d]).join(", "));
  }
  if (r.startsAt || r.endsAt) tags.push(`${r.startsAt ?? "00:00"}–${r.endsAt ?? "23:59"}`);
  if (r.dailyLimit) tags.push(`Máx. ${r.dailyLimit} al día`);
  if (r.firstPurchaseOnly) tags.push("Solo primera compra");
  return tags;
}
export function registerPackageRuleRoutes(app: Hono<AppEnv>) {
  app.get("/admin/packages/rules", requireRole("admin"), async (c) => {
    const { results } = await c.env.DB.prepare("SELECT id, name, active, price_cents AS priceCents, package_days AS days, package_credits AS credits, booking_rules FROM products WHERE package_days IS NOT NULL ORDER BY active DESC, name").all<{ booking_rules: string } & Record<string, unknown>>();
    const { results: aliases } = await c.env.DB.prepare("SELECT name, product_id AS productId FROM package_product_aliases ORDER BY name").all();
    return c.json({ packages: results.map(({ booking_rules, ...p }) => ({ ...p, rules: parseRules(booking_rules) })), aliases });
  });
  app.patch("/admin/packages/rules/:id", requireRole("admin"), async (c) => {
    const id = c.req.param("id"), b = await c.req.json<{ rules?: unknown; aliases?: unknown }>();
    if (!validRules(b.rules)) return c.json({ error: "invalid_package" }, 400);
    if (b.aliases !== undefined && (!Array.isArray(b.aliases) || b.aliases.length > 50 || b.aliases.some((a) => typeof a !== "string" || !a.trim() || a.length > 120))) return c.json({ error: "invalid_package" }, 400);
    const old = await c.env.DB.prepare("SELECT booking_rules FROM products WHERE id = ? AND package_days IS NOT NULL").bind(id).first<{ booking_rules: string }>();
    if (!old) return c.json({ error: "product_not_found" }, 404);
    const raw = JSON.stringify(b.rules);
    const statements = [c.env.DB.prepare("UPDATE products SET booking_rules = ? WHERE id = ?").bind(raw, id), c.env.DB.prepare("INSERT INTO product_changes (id, product_id, field, old_value, new_value, staff_id, created_at) VALUES (?, ?, 'booking_rules', ?, ?, ?, ?)").bind(crypto.randomUUID(), id, old.booking_rules, raw, c.get("user").id, now())];
    for (const name of (b.aliases ?? []) as string[]) statements.push(c.env.DB.prepare("INSERT INTO package_product_aliases (name, product_id) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET product_id = excluded.product_id").bind(name.trim(), id));
    await c.env.DB.batch(statements);
    return c.json({ ok: true });
  });
}
