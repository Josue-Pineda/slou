import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { tz } from "./util";
import { collectedInvoices, AUTO_NOTE } from "./finance";
import { feeOf, feeRates } from "./card-fees";
import { FITUNE_SOURCE } from "./fitune-sales";

// Finanzas → Resumen → Flujo de caja: the money by the day it arrived or left,
// for paying the bills. The month's sheet says what a calendar month earned
// (the platforms pay it later); this says what was in the bank when. A cycle
// runs from the studio's cycle day (studio_settings.cash_cycle_day, 0056; 18 by
// default, the day after the last platform pays) to the day before it, a month
// later, and is named by the month it starts in: October's cycle runs from
// 18 October to 17 November and holds October's platform payments, as
// "Pagos de octubre" does. Day 1 makes cycles calendar months.
// In: platform and other payments by received_on (each says which month it
// pays), Fitune's and Nueva venta's sales by the day they were paid, net of the
// card fees, and invoices collected that Ingresos does not have. Out: teacher
// payments by paid_on and expenses by spent_on. Records without a date are
// listed apart and not counted, so a missing date shows instead of hiding.

const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const shift = (m: string, by: number) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7);
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, "0");

export function cycleOf(month: string, day: number) {
  return day === 1 ? { from: `${month}-01`, to: monthEnd(month) } : { from: `${month}-${pad(day)}`, to: `${shift(month, 1)}-${pad(day - 1)}` };
}

export function registerCashFlowRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");

  app.get("/admin/finance/cashflow", admin, async (c) => {
    const month = c.req.query("month");
    if (!isMonth(month)) return c.json({ error: "invalid_period" }, 400);
    const db = c.env.DB, off = tz(c.env);
    const setting = await db.prepare("SELECT value FROM studio_settings WHERE key = 'cash_cycle_day'").first<{ value: string }>();
    const cycleDay = Math.min(28, Math.max(1, Number(setting?.value) || 1));
    const { from, to } = cycleOf(month, cycleDay);
    const [payments, undatedIn, fitune, counter, teachers, spent, undatedOut] = await db.batch([
      // Payments recorded in Ingresos (not Fitune's synced sales, counted below by sale day).
      db.prepare(
        `SELECT e.id, s.name, s.kind, e.period, e.received_on AS receivedOn, e.amount_cents AS cents FROM income_entries e JOIN income_sources s ON s.id = e.source_id
         WHERE e.voided_at IS NULL AND e.id NOT LIKE 'fitune-%' AND e.received_on BETWEEN ? AND ? ORDER BY e.received_on, s.name`,
      ).bind(from, to),
      db.prepare(
        `SELECT e.id, s.name, e.period, e.amount_cents AS cents FROM income_entries e JOIN income_sources s ON s.id = e.source_id
         WHERE e.voided_at IS NULL AND e.id NOT LIKE 'fitune-%' AND e.received_on IS NULL AND e.period BETWEEN ? AND ? ORDER BY e.period, s.name`,
      ).bind(shift(month, -1), month),
      db.prepare(
        `SELECT channel, method, SUM(amount_cents) AS cents, COUNT(*) AS n FROM fitune_sales
         WHERE status = 'paid' AND amount_cents > 0 AND paid_on BETWEEN ? AND ? GROUP BY channel, method`,
      ).bind(from, to),
      db.prepare(
        `SELECT s.payment_method AS method, SUM(s.total_cents) AS cents, COUNT(*) AS n FROM sales s
         WHERE s.voided_at IS NULL AND s.payment_method IN ('card', 'cash') AND date(s.created_at, '${off}') BETWEEN ? AND ? GROUP BY s.payment_method`,
      ).bind(from, to),
      db.prepare(
        `SELECT t.name, SUM(p.amount_cents) AS cents FROM teacher_payments p JOIN teachers t ON t.id = p.teacher_id
         WHERE p.voided_at IS NULL AND p.paid_on BETWEEN ? AND ? GROUP BY t.id ORDER BY cents DESC`,
      ).bind(from, to),
      db.prepare(
        `SELECT id, kind, category, concept, period, spent_on AS spentOn, amount_cents AS cents FROM expenses
         WHERE voided_at IS NULL AND spent_on BETWEEN ? AND ? ORDER BY spent_on, concept`,
      ).bind(from, to),
      // Paid (registered by a person) but without the day: not counted until it has one.
      db.prepare(
        `SELECT id, kind, concept, period, amount_cents AS cents FROM expenses
         WHERE voided_at IS NULL AND spent_on IS NULL AND COALESCE(note, '') <> '${AUTO_NOTE}' AND period BETWEEN ? AND ? ORDER BY period, concept`,
      ).bind(month, shift(month, 1)),
    ]);
    const rates = await feeRates(db);
    type F = { channel: "web" | "pos"; method: string | null; cents: number; n: number };
    const fit = fitune.results as F[];
    const sumOf = (rows: F[]) => rows.reduce((n, r) => n + r.cents, 0);
    const webCard = fit.filter((r) => r.channel === "web" && r.method === "card"), posCard = fit.filter((r) => r.channel === "pos" && r.method === "card");
    const fituneGross = sumOf(fit);
    const fituneFee = feeOf(rates.stripe, sumOf(webCard), webCard.reduce((n, r) => n + r.n, 0)) + feeOf(rates.terminal, sumOf(posCard), posCard.reduce((n, r) => n + r.n, 0));
    const ct = counter.results as { method: string; cents: number; n: number }[];
    const counterGross = ct.reduce((n, r) => n + r.cents, 0);
    const card = ct.find((r) => r.method === "card");
    const counterFee = card ? feeOf(rates.terminal, card.cents, card.n) : 0;
    const invoices = await collectedInvoices(db, from, to);
    const pays = payments.results as { id: string; name: string; kind: string; period: string; receivedOn: string; cents: number }[];
    const inLines = [
      ...pays.map((p) => ({ key: p.id, label: p.name, kind: p.kind === "platform" ? "platform" : "other", period: p.period, on: p.receivedOn, cents: p.cents })),
      ...invoices.map((i) => ({ key: i.id, label: i.platform, kind: "platform", period: i.period, on: i.paidOn!, cents: i.receivedCents })),
    ].sort((a, b) => a.on.localeCompare(b.on) || a.label.localeCompare(b.label));
    const sales = [
      ...(fituneGross ? [{ key: FITUNE_SOURCE, label: "Fitune (paquetes)", grossCents: fituneGross, feeCents: fituneFee, netCents: fituneGross - fituneFee }] : []),
      ...(counterGross ? [{ key: "counter", label: "Nueva venta", grossCents: counterGross, feeCents: counterFee, netCents: counterGross - counterFee }] : []),
    ];
    const spentRows = spent.results as { id: string; kind: string; category: string; concept: string; period: string; spentOn: string; cents: number }[];
    const teacherRows = teachers.results as { name: string; cents: number }[];
    const totalIn = inLines.reduce((n, r) => n + r.cents, 0) + sales.reduce((n, r) => n + r.netCents, 0);
    const totalOut = teacherRows.reduce((n, r) => n + r.cents, 0) + spentRows.reduce((n, r) => n + r.cents, 0);
    return c.json({
      month, cycleDay, from, to,
      income: { payments: inLines, sales, total: totalIn },
      expenses: { teachers: teacherRows, spent: spentRows, total: totalOut },
      result: totalIn - totalOut,
      undated: { income: undatedIn.results, expenses: undatedOut.results },
      missingRates: [rates.terminal, rates.stripe].filter((r) => r.ratePpm === null).map((r) => r.id),
    });
  });

  // The day cycles start (1–28).
  app.put("/admin/finance/cashflow/cycle-day", admin, async (c) => {
    const b = await c.req.json<{ day?: number }>();
    if (!Number.isInteger(b.day) || b.day! < 1 || b.day! > 28) return c.json({ error: "invalid_day" }, 400);
    await c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES ('cash_cycle_day', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(b.day)).run();
    return c.json({ ok: true });
  });
}
