import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { now } from "./db";
import { isDate, offsetHours } from "./util";
import { extensionAuth } from "./messages";

// Fitune's own sales — its website (paid through Stripe) and its point of sale at
// the front desk — read from its admin by the Chrome extension (hook.js, query
// "invoices"). Until 10-nov they reached Slou only as one monthly figure typed
// from the reception spreadsheet. Each sync replaces the orders paid on the dates
// it read, then rebuilds that month's two income entries of the Fitune source.

export interface FituneSaleRow {
  id: string | number; orderNumber?: number | null; paidAt: string; channel: string; method?: string | null; status: string;
  amountCents: number; discountCents?: number | null; product?: string | null; customer?: string | null; email?: string | null; seller?: string | null;
}
export const FITUNE_SOURCE = "src-fitune";
const CHANNELS = { web: "web (Stripe)", pos: "recepción (POS de Fitune)" } as const;
type Channel = keyof typeof CHANNELS;
// One entry per channel and month, with a fixed id: a sync updates it in place.
export const fituneEntryId = (channel: Channel, month: string) => `fitune-${channel}-${month}`;

const text = (v: unknown, max = 120) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
// "2026-11-08 21:43:50" (UTC) → the studio's date.
export function studioDate(paidAt: string, offset: number) {
  const t = Date.parse(paidAt.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(paidAt) ? "" : "Z"));
  return Number.isNaN(t) ? null : new Date(t + offset * 3_600_000).toISOString().slice(0, 10);
}

function clean(rows: unknown, offset: number, from: string, to: string) {
  if (!Array.isArray(rows)) return null;
  const out = new Map<string, { id: string; orderNumber: number | null; paidAt: string; paidOn: string; channel: Channel; method: string | null; status: string; amountCents: number; discountCents: number; product: string | null; customer: string | null; email: string | null; seller: string | null }>();
  for (const r of rows as FituneSaleRow[]) {
    const id = r && (typeof r.id === "string" || typeof r.id === "number") ? String(r.id) : null;
    const paidOn = typeof r?.paidAt === "string" ? studioDate(r.paidAt, offset) : null;
    const channel = r?.channel === "website" || r?.channel === "web" ? "web" : r?.channel === "pos" ? "pos" : null;
    const status = text(r?.status, 30);
    if (!id || !paidOn || !channel || !status || paidOn < from || paidOn > to) continue;
    if (!Number.isInteger(r.amountCents) || r.amountCents < 0) continue;
    out.set(id, {
      id, orderNumber: Number.isInteger(r.orderNumber) ? r.orderNumber! : null, paidAt: r.paidAt, paidOn, channel,
      method: text(r.method, 30), status, amountCents: r.amountCents, discountCents: Number.isInteger(r.discountCents) ? Math.max(0, r.discountCents!) : 0,
      product: text(r.product), customer: text(r.customer), email: text(r.email), seller: text(r.seller),
    });
  }
  return [...out.values()];
}

const monthsBetween = (from: string, to: string) => {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 7)) out.push(m);
  return out;
};

// The month's paid orders per channel, written as that month's income entries.
// A voided entry (someone corrected it by hand) is left alone; a channel with
// nothing paid has no entry.
export async function rebuildFituneIncome(db: D1Database, months: string[], userId: string) {
  const at = now();
  const stmts: D1PreparedStatement[] = [];
  for (const month of months) for (const channel of Object.keys(CHANNELS) as Channel[]) {
    const id = fituneEntryId(channel, month);
    stmts.push(db.prepare(
      `INSERT INTO income_entries (id, source_id, period, received_on, amount_cents, note, created_by, created_at)
       SELECT ?1, ?2, ?3, MAX(paid_on), SUM(amount_cents), 'Ventas de Fitune · ' || ?4 || ' · ' || COUNT(*) || CASE COUNT(*) WHEN 1 THEN ' orden' ELSE ' órdenes' END || ' (automático)', ?6, ?7
       FROM fitune_sales WHERE status = 'paid' AND channel = ?5 AND substr(paid_on, 1, 7) = ?3 AND amount_cents > 0 HAVING COUNT(*) > 0
       ON CONFLICT (id) DO UPDATE SET amount_cents = excluded.amount_cents, received_on = excluded.received_on, note = excluded.note WHERE income_entries.voided_at IS NULL`,
    ).bind(id, FITUNE_SOURCE, month, CHANNELS[channel], channel, userId, at));
    stmts.push(db.prepare(
      `DELETE FROM income_entries WHERE id = ?1 AND voided_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM fitune_sales WHERE status = 'paid' AND channel = ?2 AND substr(paid_on, 1, 7) = ?3 AND amount_cents > 0)`,
    ).bind(id, channel, month));
  }
  await db.batch(stmts);
}

// Whether a month's Fitune income comes from the synced orders (then nobody types it).
export async function fituneAutomatic(db: D1Database, month: string) {
  return !!(await db.prepare("SELECT 1 FROM fitune_sales WHERE substr(paid_on, 1, 7) = ? LIMIT 1").bind(month).first());
}

async function saveStatus(c: Context<AppEnv>, s: Record<string, unknown>) {
  await c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES ('fitune_sales_sync', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify({ ...s, at: now() })).run();
}

export function registerFituneSalesRoutes(app: Hono<AppEnv>) {
  // The extension's sync: { from, to, rows } (studio dates, orders paid in them) or { error }.
  app.post("/fitune/sales", async (c) => {
    const denied = await extensionAuth(c);
    if (denied) return denied;
    const b = await c.req.json<{ from?: string; to?: string; rows?: unknown; error?: string }>().catch(() => ({} as Record<string, never>));
    if (typeof b.error === "string" && b.error.trim()) {
      await saveStatus(c, { ok: false, error: b.error.trim().slice(0, 300) });
      return c.json({ ok: true });
    }
    if (!isDate(b.from) || !isDate(b.to) || b.from > b.to) return c.json({ error: "invalid_range" }, 400);
    if ((Date.parse(b.to) - Date.parse(b.from)) / 86_400_000 > 92) return c.json({ error: "range_too_long" }, 400);
    const rows = clean(b.rows, offsetHours(c.env), b.from, b.to);
    if (!rows) return c.json({ error: "invalid_rows" }, 400);
    if (rows.length > 3000) return c.json({ error: "too_many" }, 400);
    const db = c.env.DB;
    // An empty answer (an expired session) must not erase what was loaded.
    if (!rows.length) {
      const had = await db.prepare("SELECT COUNT(*) AS n FROM fitune_sales WHERE paid_on BETWEEN ? AND ?").bind(b.from, b.to).first<{ n: number }>();
      if (had?.n) { await saveStatus(c, { ok: false, error: "empty_report", from: b.from, to: b.to }); return c.json({ error: "empty_report" }, 409); }
    }
    const at = now();
    const stmts = [
      db.prepare("DELETE FROM fitune_sales WHERE paid_on BETWEEN ?1 AND ?2 AND id NOT IN (SELECT value FROM json_each(?3))").bind(b.from, b.to, JSON.stringify(rows.map((r) => r.id))),
      ...rows.map((r) => db.prepare(
        `INSERT INTO fitune_sales (id, order_number, paid_at, paid_on, channel, method, status, amount_cents, discount_cents, product, customer, email, seller, synced_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT (id) DO UPDATE SET order_number = excluded.order_number, paid_at = excluded.paid_at, paid_on = excluded.paid_on, channel = excluded.channel,
           method = excluded.method, status = excluded.status, amount_cents = excluded.amount_cents, discount_cents = excluded.discount_cents,
           product = excluded.product, customer = excluded.customer, email = excluded.email, seller = excluded.seller, synced_at = excluded.synced_at`,
      ).bind(r.id, r.orderNumber, r.paidAt, r.paidOn, r.channel, r.method, r.status, r.amountCents, r.discountCents, r.product, r.customer, r.email, r.seller, at)),
    ];
    for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
    const months = monthsBetween(b.from, b.to);
    await rebuildFituneIncome(db, months, c.get("user").id);
    const paid = rows.filter((r) => r.status === "paid");
    const sum = (ch: Channel) => paid.filter((r) => r.channel === ch).reduce((n, r) => n + r.amountCents, 0);
    const result = { ok: true, from: b.from, to: b.to, orders: rows.length, paid: paid.length, webCents: sum("web"), posCents: sum("pos"), months };
    await saveStatus(c, result);
    return c.json(result);
  });
}
