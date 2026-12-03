import { classCatalogs, resolveClassType, classGroupRateSQL, CLASS_GROUP_RATE_SQL } from "./class-catalogs";
import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isDate, localToday, normalizeTime, tz } from "./util";
import { settleClass } from "./bookings";
import { STUDIO_BEDS } from "./rules";
import { FITUNE_SOURCE, fituneAutomatic } from "./fitune-sales";
import { invoiceMath, ratesFor, splitWithVat, type InvoiceKind } from "./tax";
import { paidVisits, personVisits, visitCaps } from "./platform-cap";
import { paymentFees } from "./card-fees";
import { ATTENDANCE_PAY_SQL, weeklyClassPay } from "./teacher-pay";
import { comparePayrollScenarios, isPayrollDate, parseDefaultPeople, payrollProjection } from "./payroll-projection";
import { payrollScenariosForWeek, readPayrollScenarios, savePayrollScenario } from "./payroll-scenarios";

// Studio bookkeeping (admin-only): teachers and their pay, income by platform,
// fixed and variable expenses, and the month's income statement.
// Every list is by month (YYYY-MM). Nothing is deleted; mistakes are voided.

type Ctx = Context<AppEnv>;
const SCHEMES = ["per_class_tiered", "per_class_flat", "weekly_fixed"] as const;
const METHODS = ["cash", "transfer"] as const;
const TIMETABLE_DISPLAY_HOURS = "timetable_display_hours";

const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const isCents = (v: unknown, min = 0): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= 100_000_000;
const text = (v: unknown, max: number) => {
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ");
  return t.length >= 1 && t.length <= max ? t : null;
};
const optText = (v: unknown, max: number) => (v === undefined || v === null || v === "" ? null : text(v, max));
// The single definition of "this fixed cost is paid for month m", shared by the
// expenses list and the home alerts so they can never disagree. A row the app
// booked by itself (AUTO_NOTE) counts only once someone confirms the payment
// date; any row registered by a person (by hand or imported) is paid already.
export const AUTO_NOTE = "Automático";
export const settledIn = (m: string) =>
  `EXISTS (SELECT 1 FROM expenses e WHERE e.recurring_id = r.id AND e.period = ${m} AND e.voided_at IS NULL
     AND (e.spent_on IS NOT NULL OR COALESCE(e.note, '') <> '${AUTO_NOTE}'))`;
// The app-booked row still waiting for "Ya se pagó", if any.
export const unconfirmedIn = (m: string) =>
  `(SELECT e.id FROM expenses e WHERE e.recurring_id = r.id AND e.period = ${m} AND e.voided_at IS NULL
     AND e.note = '${AUTO_NOTE}' AND e.spent_on IS NULL AND NOT ${settledIn(m)} LIMIT 1)`;

// SQL: is recurring row `r` due in month `m` (both 'YYYY-MM' expressions)?
// Monthly ones always are; every-N ones when the month distance to cycle_from is a multiple of N.
const monthIndex = (m: string) => `(CAST(substr(${m}, 1, 4) AS INTEGER) * 12 + CAST(substr(${m}, 6, 2) AS INTEGER))`;
export const dueIn = (m: string) =>
  `(r.every_months = 1 OR r.cycle_from IS NULL OR (${monthIndex(m)} - ${monthIndex("r.cycle_from")}) % r.every_months = 0)`;

// The category and account a fixed cost's rows are booked under: its configured
// defaults first, then the latest non-voided entry, else "Gastos fijos" / SLOU.
const FIXED_CATEGORY_SQL = `COALESCE((SELECT k.name FROM expense_categories k WHERE k.id = r.category_id), (SELECT name FROM expense_categories WHERE id = 'cat-fijos'))`;
const FIXED_ACCOUNT_SQL = `COALESCE(
  (SELECT a.name FROM money_accounts a WHERE a.id = r.account_id),
  (SELECT x.paid_from FROM expenses x WHERE x.recurring_id = r.id AND x.voided_at IS NULL ORDER BY x.period DESC, x.created_at DESC LIMIT 1),
  (SELECT name FROM money_accounts WHERE id = 'acc-slou')
)`;

// Books every automatic fixed cost (same amount each month) for each month
// from its start up to the current one, in one statement. A month that already
// has a row for it, even a voided one, is left alone: voiding means "not this month".
export function autoExpenses(c: Ctx) {
  return c.env.DB.prepare(
    `WITH RECURSIVE m(p) AS (
       SELECT MIN(auto_from) FROM recurring_expenses WHERE auto_from IS NOT NULL AND active = 1
       UNION ALL SELECT strftime('%Y-%m', p || '-01', '+1 month') FROM m WHERE p < ?1
     )
     INSERT INTO expenses (id, kind, recurring_id, category, concept, period, spent_on, amount_cents, paid_from, note, created_by, created_at)
     SELECT lower(hex(randomblob(16))), 'fixed', r.id, ${FIXED_CATEGORY_SQL}, r.name, m.p, NULL, r.expected_cents,
            ${FIXED_ACCOUNT_SQL},
            '${AUTO_NOTE}', ?2, ?3
     FROM recurring_expenses r JOIN m ON m.p >= r.auto_from AND m.p <= ?1
     WHERE r.active = 1 AND r.auto_from IS NOT NULL AND r.expected_cents > 0 AND ${dueIn("m.p")}
       AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.recurring_id = r.id AND e.period = m.p)`,
  ).bind(localToday(c.env).slice(0, 7), c.get("user").id, now()).run();
}

const monthOf = (c: Ctx) => {
  const m = c.req.query("month");
  return isMonth(m) ? m : localToday(c.env).slice(0, 7);
};
const shiftMonth = (m: string, by: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
// Monday..Sunday of the week a date falls in.
const weekOf = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  const mon = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000);
  return [mon.toISOString().slice(0, 10), new Date(mon.getTime() + 6 * 86_400_000).toISOString().slice(0, 10)];
};
const bad = (c: Ctx, error: string, status: 400 | 404 | 409 = 400) => c.json({ error }, status);

// ---------- the month's money, one definition for every screen ----------
//
// Income = what Ingresos records (income_entries, by period) + Front Desk sales
// (sale_items, by the day sold) + invoices collected that month that Ingresos
// does not have yet. An invoice is already in Ingresos when it is linked to a
// live entry, or when a live entry of the same platform was received the very
// day the invoice was paid (that entry is its deposit, recorded by hand).
// Expenses = teacher payments (by payment day, as Nómina pays them) + fixed and
// variable expenses (by period). Resumen, Ingresos, Gastos and Inicio all read
// these numbers, so the balance can never differ between screens.

export type InvoiceStatus = "open" | "linked" | "same_day" | "counted";
type InvoiceRow = {
  id: string; issuedOn: string; period: string; customer: string; sourceId: string | null; source: string | null; concept: string | null;
  subtotalCents: number; vatCents: number | null; vatPpm: number; isrRetPpm: number; vatRetPpm: number; uuid: string | null; paidOn: string | null;
  receivedCents: number | null; linked: number; sameDay: number;
};
const INVOICE_SQL = `
  SELECT i.id, i.issued_on AS issuedOn, i.period, i.customer, i.source_id AS sourceId, s.name AS source, i.concept,
         i.subtotal_cents AS subtotalCents, i.vat_cents AS vatCents, i.vat_ppm AS vatPpm, i.isr_ret_ppm AS isrRetPpm, i.vat_ret_ppm AS vatRetPpm,
         i.uuid, i.paid_on AS paidOn,
         COALESCE(e.amount_cents, i.received_cents) AS receivedCents, e.id IS NOT NULL AS linked,
         EXISTS (SELECT 1 FROM income_entries x WHERE x.voided_at IS NULL AND i.paid_on IS NOT NULL AND x.source_id = i.source_id AND x.received_on = i.paid_on) AS sameDay
  FROM invoices i LEFT JOIN income_sources s ON s.id = i.source_id LEFT JOIN income_entries e ON e.id = i.income_entry_id AND e.voided_at IS NULL
  WHERE i.voided_at IS NULL`;
function shapeInvoice(r: InvoiceRow) {
  const m = invoiceMath(r.subtotalCents, { vat: r.vatPpm, isrRet: r.isrRetPpm, vatRet: r.vatRetPpm }, r.vatCents);
  const status: InvoiceStatus = !r.paidOn ? "open" : r.linked ? "linked" : r.sameDay ? "same_day" : "counted";
  return {
    id: r.id, issuedOn: r.issuedOn, period: r.period, customer: r.customer, sourceId: r.sourceId, platform: r.source ?? r.customer, concept: r.concept,
    uuid: r.uuid, paidOn: r.paidOn, subtotalCents: m.subtotal, vatCents: m.vat, withheldCents: m.isrRet + m.vatRet, totalCents: m.total,
    receivedCents: r.receivedCents ?? m.total, status,
  };
}
export type MonthInvoice = ReturnType<typeof shapeInvoice>;
// Invoices collected between two days that Ingresos does not have (status
// "counted"): money in on their paid_on day, for the cash flow.
export async function collectedInvoices(db: D1Database, from: string, to: string) {
  const rows = (await db.prepare(`${INVOICE_SQL} AND i.paid_on BETWEEN ? AND ?`).bind(from, to).all<InvoiceRow>()).results;
  return rows.map(shapeInvoice).filter((r) => r.status === "counted");
}
// ---------- income per platform: collected, or estimated until it is ----------
//
// Per platform and service month: what is collected = income entries of that
// period + invoices of that period counted above (collected, not in Ingresos).
// Until something is collected, the month carries an estimate, marked as such:
// the open invoices for that period, else the platform's own rule — classes ×
// class rate (Koltin, a subtotal) or attended visits × visit rate (Fitpass, $80
// with VAT). A platform without a rate shows its check-ins and no money until
// it is invoiced or collected: amounts are never averaged or guessed. The
// estimate is the deposit, as Facturas books it on collection: subtotal + VAT −
// the withholdings of the platform's fiscal customer — or, when the platform
// keeps a commission, visits × its net rate per visit (visit_net_cents, 0051),
// read from its own payment reports.
// Each row also carries the gross (subtotal + VAT, before withholdings): the
// figure the reception spreadsheet writes down, next to the net deposit.
export type PlatformBasis = "collected" | "invoiced" | "classes" | "visits" | "none";
const platformKey = (name: string) => name.toLowerCase().replace(/\s+/g, "");
export async function platformIncome(db: D1Database, from: string, to: string) {
  const [sources, classes, entries, invoices, customers] = await db.batch([
    db.prepare("SELECT id, name, visit_rate_cents AS visitRateCents, visit_net_cents AS visitNetCents, class_rate_cents IS NOT NULL AS perClass FROM income_sources WHERE kind = 'platform' AND active = 1 ORDER BY name"),
    db.prepare(
      `SELECT s.id AS sourceId, substr(k.class_date, 1, 7) AS month, SUM(1 - k.cancelled) AS classes,
              COALESCE(SUM(CASE WHEN k.cancelled = 0 THEN COALESCE(${CLASS_GROUP_RATE_SQL}, 0) ELSE 0 END), 0) AS cents
       FROM teacher_classes k JOIN income_sources s ON s.id = k.source_id
       WHERE k.voided_at IS NULL AND substr(k.class_date, 1, 7) BETWEEN ? AND ? GROUP BY s.id, month`,
    ).bind(from, to),
    db.prepare(
      `SELECT source_id AS sourceId, period AS month, SUM(amount_cents) AS cents FROM income_entries
       WHERE voided_at IS NULL AND period BETWEEN ? AND ? GROUP BY source_id, period`,
    ).bind(from, to),
    db.prepare(`${INVOICE_SQL} AND i.period BETWEEN ? AND ?`).bind(from, to),
    db.prepare("SELECT source_id AS sourceId, kind, retains_vat AS retainsVat FROM tax_customers WHERE source_id IS NOT NULL AND active = 1"),
  ]);
  type Src = { id: string; name: string; visitRateCents: number | null; visitNetCents: number | null; perClass: number };
  const key = (a: string | null, m: string) => `${a}|${m}`;
  const sumBy = <T,>(rows: T[], k: (r: T) => string, v: (r: T) => number) => rows.reduce((m, r) => m.set(k(r), (m.get(k(r)) ?? 0) + v(r)), new Map<string, number>());
  const shaped = (invoices.results as InvoiceRow[]).map(shapeInvoice);
  const paid = shaped.filter((r) => r.status !== "open");
  const counted = sumBy(shaped.filter((r) => r.status === "counted"), (r) => key(r.sourceId, r.period), (r) => r.receivedCents);
  const open = sumBy(shaped.filter((r) => r.status === "open"), (r) => key(r.sourceId, r.period), (r) => r.totalCents);
  const openGross = sumBy(shaped.filter((r) => r.status === "open"), (r) => key(r.sourceId, r.period), (r) => r.subtotalCents + r.vatCents);
  const paidReceipts = sumBy(paid, (r) => key(r.sourceId, r.period), (r) => r.receivedCents);
  const paidGross = sumBy(paid, (r) => key(r.sourceId, r.period), (r) => r.subtotalCents + r.vatCents);
  const recorded = sumBy(entries.results as { sourceId: string; month: string; cents: number }[], (r) => key(r.sourceId, r.month), (r) => r.cents);
  const classRows = new Map((classes.results as { sourceId: string; month: string; classes: number; cents: number }[]).map((r) => [key(r.sourceId, r.month), r]));
  // Paid visits: each person up to the platform's monthly cap (TotalPass pays 12).
  const visitRows = paidVisits(await personVisits(db, from, to), await visitCaps(db));
  const rates = new Map((customers.results as { sourceId: string; kind: InvoiceKind; retainsVat: number }[]).map((r) => [r.sourceId, ratesFor(r.kind, !!r.retainsVat)]));
  const months: string[] = [];
  for (let m = from; m <= to; m = shiftMonth(m, 1)) months.push(m);
  const rows = months.flatMap((month) => (sources.results as Src[]).map((src) => {
    const r = rates.get(src.id) ?? ratesFor("general");
    // Gross behind a deposit: subtotal + VAT, before the customer's withholdings.
    const grossOf = (net: number) => Math.round((net * (1_000_000 + r.vat)) / (1_000_000 + r.vat - r.isrRet - r.vatRet));
    const k = key(src.id, month);
    const cls = classRows.get(k);
    const nVisits = visitRows.get(key(platformKey(src.name), month)) ?? 0;
    const collectedCents = (recorded.get(k) ?? 0) + (counted.get(k) ?? 0);
    // Invoices give the exact gross of what they cover; the rest is worked back from the deposit.
    const collectedGrossCents = collectedCents ? (paidGross.get(k) ?? 0) + grossOf(Math.max(0, collectedCents - (paidReceipts.get(k) ?? 0))) : 0;
    const deposit = (subtotal: number) => invoiceMath(subtotal, r).total;
    let basis: PlatformBasis = "none";
    let estimateCents = 0, estimateGrossCents = 0;
    if (collectedCents > 0) basis = "collected";
    else if (open.get(k)) { basis = "invoiced"; estimateCents = open.get(k)!; estimateGrossCents = openGross.get(k) ?? 0; }
    else if (src.perClass && cls?.cents) { basis = "classes"; estimateCents = deposit(cls.cents); estimateGrossCents = cls.cents + invoiceMath(cls.cents, r).vat; }
    else if (src.visitNetCents && nVisits) {
      // The platform's own net per visit is the deposit; the gross comes from its rate, else is worked back.
      basis = "visits"; estimateCents = src.visitNetCents * nVisits;
      estimateGrossCents = src.visitRateCents ? src.visitRateCents * nVisits : grossOf(estimateCents);
    }
    else if (src.visitRateCents && nVisits) { basis = "visits"; estimateCents = deposit(splitWithVat(src.visitRateCents * nVisits, r.vat).subtotal); estimateGrossCents = src.visitRateCents * nVisits; }
    return {
      month, sourceId: src.id, name: src.name, visits: nVisits, classes: cls?.classes ?? 0, visitRateCents: src.visitRateCents, visitNetCents: src.visitNetCents,
      collectedCents, collectedGrossCents, openInvoiceCents: open.get(k) ?? 0, estimateCents, estimateGrossCents, basis,
    };
  }));
  return { rows, counted, months };
}
export type PlatformIncome = Awaited<ReturnType<typeof platformIncome>>["rows"][number];
// What the month adds on top of Ingresos: collected invoices not recorded there, and estimates.
const monthExtras = (p: Awaited<ReturnType<typeof platformIncome>>, month: string) => ({
  invoices: [...p.counted].filter(([k]) => k.endsWith(`|${month}`)).reduce((n, [, v]) => n + v, 0),
  estimated: p.rows.filter((r) => r.month === month).reduce((n, r) => n + r.estimateCents, 0),
});

export async function monthTotals(db: D1Database, month: string, off: string) {
  const [byKind, counter, teachers, spend] = await db.batch([
    db.prepare(
      `SELECT s.kind, COALESCE(SUM(e.amount_cents), 0) AS cents FROM income_entries e JOIN income_sources s ON s.id = e.source_id
       WHERE e.voided_at IS NULL AND e.period = ? GROUP BY s.kind`,
    ).bind(month),
    db.prepare(
      `SELECT COALESCE(SUM(i.qty * i.unit_price_cents), 0) AS cents, COUNT(DISTINCT s.id) AS n FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE s.voided_at IS NULL AND strftime('%Y-%m', s.created_at, '${off}') = ?`,
    ).bind(month),
    db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM teacher_payments WHERE voided_at IS NULL AND substr(paid_on, 1, 7) = ?").bind(month),
    db.prepare("SELECT kind, COALESCE(SUM(amount_cents), 0) AS cents FROM expenses WHERE voided_at IS NULL AND period = ? GROUP BY kind").bind(month),
  ]);
  const platforms = await platformIncome(db, month, month);
  const extras = monthExtras(platforms, month);
  // What charging the month's card sales cost (terminal and Stripe): their net is smaller by it.
  const fees = (await paymentFees(db, month, month, off)).get(month)!;
  const kind = (rows: unknown[], k: string) => (rows as { kind: string; cents: number }[]).find((r) => r.kind === k)?.cents ?? 0;
  const ct = counter.results[0] as { cents: number; n: number };
  const income = {
    platforms: kind(byKind.results, "platform"),
    other: kind(byKind.results, "other"),
    counter: ct.cents,
    counterSales: ct.n,
    invoices: extras.invoices,
    // Not collected yet: visits, classes or open invoices of platforms with nothing recorded for the month.
    estimated: extras.estimated,
    // Subtracted: card fees, by where the sales are counted (Fitune is a platform; Nueva venta is the counter).
    platformFees: fees.fitune.feeCents,
    counterFees: fees.counter.feeCents,
  };
  const expenses = { teachers: (teachers.results[0] as { cents: number }).cents, fixed: kind(spend.results, "fixed"), variable: kind(spend.results, "variable") };
  const totalIn = income.platforms + income.other + income.counter + income.invoices + income.estimated - income.platformFees - income.counterFees;
  const totalOut = expenses.teachers + expenses.fixed + expenses.variable;
  return { income: { ...income, total: totalIn }, expenses: { ...expenses, total: totalOut }, result: totalIn - totalOut, platforms: platforms.rows, fees };
}
export type MonthTotals = Awaited<ReturnType<typeof monthTotals>>;

// ---------- the month's payments: when each platform pays it ----------
//
// Finanzas keeps calendar months (1st to last day): that is how the platforms
// count visits and check-ins, and how RESICO and VAT are declared. They pay
// each month later, in the next one, each on its own day (income_sources.pay_day,
// 0056: Fitpass ~9, TotalPass ~11, Koltin ~14, Wellhub ~17). A month is closed
// when the last of its platform payments has arrived, whatever the date; until
// then each platform shows when its payment is due, and a payment past its day
// shows as late. What arrived when, for paying the bills, is the cash flow
// (cashFlow below), which groups money by the day it arrived.
export type PaymentStatus = "received" | "pending" | "late";
export type MonthPayment = { sourceId: string; name: string; expectedOn: string; receivedOn: string | null; cents: number; estimated: boolean; status: PaymentStatus };
export async function monthPayments(db: D1Database, month: string, today: string, platforms: PlatformIncome[]) {
  const next = shiftMonth(month, 1);
  const [sources, received] = await db.batch([
    db.prepare("SELECT id, name, pay_day AS payDay FROM income_sources WHERE kind = 'platform' AND active = 1 AND pay_day IS NOT NULL ORDER BY pay_day, name"),
    // The day each platform's payment for the month arrived: its income entries, or its invoices collected.
    db.prepare(
      `SELECT sourceId, MAX(day) AS day FROM (
         SELECT source_id AS sourceId, received_on AS day FROM income_entries WHERE voided_at IS NULL AND period = ?1
         UNION ALL SELECT source_id, paid_on FROM invoices WHERE voided_at IS NULL AND period = ?1 AND paid_on IS NOT NULL
       ) GROUP BY sourceId`,
    ).bind(month),
  ]);
  const days = new Map((received.results as { sourceId: string; day: string | null }[]).map((r) => [r.sourceId, r.day]));
  const items: MonthPayment[] = [];
  for (const src of sources.results as { id: string; name: string; payDay: number }[]) {
    const row = platforms.find((p) => p.month === month && p.sourceId === src.id);
    if (!row || (row.basis === "none" && !row.visits && !row.classes)) continue;
    const expectedOn = `${next}-${String(src.payDay).padStart(2, "0")}`;
    const done = row.basis === "collected";
    items.push({
      sourceId: src.id, name: src.name, expectedOn, receivedOn: done ? days.get(src.id) ?? null : null,
      cents: done ? row.collectedCents : row.estimateCents, estimated: !done,
      status: done ? "received" : today > expectedOn ? "late" : "pending",
    });
  }
  const open = items.filter((i) => i.status !== "received");
  const state = today < `${month}-01` ? "future" : today.slice(0, 7) === month ? "running" : open.length ? "waiting" : "closed";
  const dated = items.map((i) => i.receivedOn).filter((d): d is string => !!d).sort();
  return {
    state, items,
    pending: open.length, late: items.filter((i) => i.status === "late").length,
    // The day the last payment arrived (when known): the month is closed from then on.
    closedOn: state === "closed" ? dated.at(-1) ?? null : null,
    nextExpectedOn: open.map((i) => i.expectedOn).sort()[0] ?? null,
  };
}
export type MonthPayments = Awaited<ReturnType<typeof monthPayments>>;

// Expense categories and the accounts money leaves from are catalogs in D1
// (migration 0032). Forms send the id of an existing entry or a new name; a
// name matches any spelling already there (case-insensitive) or is added.
type Catalog = "expense_categories" | "money_accounts";
async function catalogEntry(c: Ctx, table: Catalog, id: unknown, name: unknown) {
  const db = c.env.DB;
  if (typeof id === "string" && id) return db.prepare(`SELECT id, name FROM ${table} WHERE id = ?`).bind(id).first<{ id: string; name: string }>();
  const n = text(name, 40);
  if (!n) return null;
  const alias = await db.prepare(`SELECT t.id, t.name FROM ${table} t JOIN catalog_aliases a ON a.entry_id = t.id WHERE a.catalog = ? AND a.name = ?`).bind(table, n).first<{ id: string; name: string }>();
  if (alias) return alias;
  const [, found] = await db.batch<{ id: string; name: string }>([
    db.prepare(`INSERT OR IGNORE INTO ${table} (id, name, created_at) VALUES (?, ?, ?)`).bind(crypto.randomUUID(), n, now()),
    db.prepare(`SELECT id, name FROM ${table} WHERE name = ?`).bind(n),
  ]);
  return found.results[0] ?? null;
}
// SQL for "the catalog's spelling of this account name, or the name as typed"
// (a new one is added to the catalog by the insert trigger).
const ACCOUNT_NAME_SQL = (v: string) => `COALESCE((SELECT a.name FROM money_accounts a JOIN catalog_aliases x ON x.entry_id = a.id WHERE x.catalog = 'money_accounts' AND x.name = ${v}), (SELECT a.name FROM money_accounts a WHERE a.name = ${v}), ${v})`;

type PayTier = { minPeople: number; rateCents: number };
type TeacherChange = { name?: string; scheme?: string; rateCents?: number | null; active?: boolean; balanceFrom?: string; tiers?: PayTier[] | null; tiersFrom?: string; birthday?: string | null };
// 'MM-DD', no year (as users.birthday); null clears it.
const validBirthday = (v: unknown) => v === null || (typeof v === "string" && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v));
const validTiers = (tiers: unknown): tiers is PayTier[] => Array.isArray(tiers) && tiers.length > 0 && tiers.length <= 10
  && tiers.every((t) => t && Number.isInteger(t.minPeople) && t.minPeople >= 0 && t.minPeople <= 100 && isCents(t.rateCents))
  && tiers.some((t) => t.minPeople === 0) && new Set(tiers.map((t) => t.minPeople)).size === tiers.length;
function payRuleError(b: TeacherChange) {
  if (b.tiers === undefined) return null;
  if (!isDate(b.tiersFrom)) return "invalid_date";
  const date = new Date(`${b.tiersFrom}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== b.tiersFrom) return "invalid_date";
  return b.tiers === null || validTiers(b.tiers) ? null : "invalid_tiers";
}
function payRuleStatement(c: Ctx, id: string, b: TeacherChange) {
  return c.env.DB.prepare(`INSERT INTO teacher_pay_rules (teacher_id, starts_on, tiers_json, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(teacher_id, starts_on) DO UPDATE SET tiers_json = excluded.tiers_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(id, b.tiersFrom, b.tiers === null ? null : JSON.stringify([...b.tiers!].sort((a, b) => a.minPeople - b.minPeople)), c.get("user").id, now());
}
async function attendancePay(db: D1Database, teacherId: string, date: string, people: number) {
  const row = await db.prepare(`SELECT ${ATTENDANCE_PAY_SQL("?1", "?2", "?3")} AS cents`).bind(teacherId, date, people).first<{ cents: number }>();
  return row?.cents ?? 0;
}
function repriceAttendanceStatement(db: D1Database, teacherId: string, startsOn: string) {
  return db.prepare(`UPDATE teacher_classes SET pay_cents = ${ATTENDANCE_PAY_SQL("teacher_classes.teacher_id", "teacher_classes.class_date", "teacher_classes.people")}
    WHERE teacher_id = ?1 AND class_date >= ?2 AND voided_at IS NULL AND cancelled = 0 AND pay_custom = 0 AND people IS NOT NULL`)
    .bind(teacherId, startsOn);
}

interface TeacherRow { id: string; name: string; pay_scheme: (typeof SCHEMES)[number]; rate_cents: number | null; active: number; balance_from: string }

// What each teacher is owed: classes minus payments, both from her balance_from day.
// What a class would pay under the studio's attendance table: used to value
// classes taught for free by a partner (cancelled ones are worth $0).
const STANDARD_PAY_SQL = (k: string) => `CASE WHEN ${k}.cancelled = 1 THEN 0 ELSE COALESCE(
  (SELECT rate_cents FROM pay_tiers WHERE min_people <= COALESCE(${k}.people, 1) ORDER BY min_people DESC LIMIT 1), 0) END`;
const UNPAID = "t.pay_scheme = 'per_class_flat' AND COALESCE(t.rate_cents, 0) = 0";

export const OWED_SQL = `
  COALESCE((SELECT SUM(pay_cents) FROM teacher_classes k WHERE k.teacher_id = t.id AND k.voided_at IS NULL AND k.class_date >= t.balance_from), 0)
  + COALESCE((SELECT SUM(amount_cents) FROM teacher_extras x WHERE x.teacher_id = t.id AND x.voided_at IS NULL AND x.extra_date >= t.balance_from), 0)
  - COALESCE((SELECT SUM(amount_cents) FROM teacher_payments p WHERE p.teacher_id = t.id AND p.voided_at IS NULL AND p.paid_on >= t.balance_from), 0)`;

// A re-logged slot can leave a payment with its former teacher. Only surface
// cases where that week's payments exceed what she still has recorded there.
const PAYMENT_WEEK_SQL = (p: string) => `COALESCE(${p}.week_start, date(${p}.paid_on, 'weekday 0', '-6 days'))`;
const PAYMENT_REVIEW_SQL = `
  WITH reassigned AS (
    SELECT DISTINCT k.class_date, k.teacher_id AS new_teacher, old.teacher_id AS old_teacher,
           date(k.class_date, 'weekday 0', '-6 days') AS week_start
    FROM teacher_classes k JOIN teacher_classes old ON old.class_date = k.class_date
      AND ((k.schedule_id IS NOT NULL AND k.schedule_id = old.schedule_id)
        OR (k.day_plan_id IS NOT NULL AND k.day_plan_id = old.day_plan_id))
    WHERE k.class_date <= ? AND k.voided_at IS NULL AND k.cancelled = 0 AND old.cancelled = 0
      AND old.voided_at <= k.created_at AND old.teacher_id <> k.teacher_id
  )
  SELECT p.id, p.paid_on AS paidOn, p.amount_cents AS amountCents, former.name AS previousTeacher,
         current.id AS currentTeacherId, current.name AS currentTeacher, MIN(m.class_date) AS classDate
  FROM reassigned m JOIN teachers former ON former.id = m.old_teacher JOIN teachers current ON current.id = m.new_teacher
  JOIN teacher_payments p ON p.teacher_id = m.old_teacher AND ${PAYMENT_WEEK_SQL("p")} = m.week_start
  WHERE p.voided_at IS NULL AND p.paid_on >= former.balance_from AND m.class_date >= former.balance_from
    AND (SELECT SUM(q.amount_cents) FROM teacher_payments q WHERE q.teacher_id = m.old_teacher
          AND ${PAYMENT_WEEK_SQL("q")} = m.week_start AND q.voided_at IS NULL AND q.paid_on >= former.balance_from)
      > COALESCE((SELECT SUM(c.pay_cents) FROM teacher_classes c WHERE c.teacher_id = m.old_teacher
          AND c.class_date BETWEEN m.week_start AND date(m.week_start, '+6 days')
          AND c.class_date >= former.balance_from AND c.voided_at IS NULL), 0)
      + COALESCE((SELECT SUM(x.amount_cents) FROM teacher_extras x WHERE x.teacher_id = m.old_teacher
          AND x.extra_date BETWEEN m.week_start AND date(m.week_start, '+6 days')
          AND x.extra_date >= former.balance_from AND x.voided_at IS NULL), 0)
  GROUP BY p.id, m.new_teacher ORDER BY classDate DESC, p.paid_on DESC`;

// The day a week's pay is dated unless told otherwise: teachers are paid on the
// last day the studio gave classes that week (usually Sunday); while the week is
// still running, today.
const payDayOf = async (db: D1Database, mon: string, sun: string, today: string) => {
  if (sun >= today) return today;
  const last = await db.prepare("SELECT MAX(class_date) AS d FROM teacher_classes WHERE voided_at IS NULL AND cancelled = 0 AND class_date BETWEEN ? AND ?")
    .bind(mon, sun).first<{ d: string | null }>();
  return last?.d ?? sun;
};

export type TeacherPayState = "overdue" | "due_today" | "today_last" | "in_progress" | "paid" | "idle";

// Shared weekly payroll board for both Nómina (/admin/finance/payroll) and Inicio (/staff/home),
// so the home alert and the "Para pagar hoy" list always follow the exact same rule:
// each teacher becomes ready to pay once today reaches her last planned class day of the week
// (or immediately if she still has unpaid balance from earlier weeks).
export async function payrollWeekBoard(db: D1Database, today: string, selectedWeek?: string | null) {
  const [mon, sun] = weekOf(isDate(selectedWeek) ? selectedWeek : today);
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${mon}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  const [teachers, classes, later, slots, overrides, extras, recent, added, reviews] = await db.batch([
    db.prepare(
      `SELECT t.id, t.name, t.pay_scheme AS scheme, t.rate_cents AS rateCents, (${UNPAID}) AS partner, ${OWED_SQL} AS owedCents, t.balance_from AS balanceFrom,
         (SELECT p.method FROM teacher_payments p WHERE p.teacher_id = t.id AND p.voided_at IS NULL ORDER BY p.paid_on DESC, p.created_at DESC LIMIT 1) AS lastMethod,
         (SELECT p.paid_from FROM teacher_payments p WHERE p.teacher_id = t.id AND p.voided_at IS NULL ORDER BY p.paid_on DESC, p.created_at DESC LIMIT 1) AS lastPaidFrom,
         COALESCE((SELECT SUM(p.amount_cents) FROM teacher_payments p WHERE p.teacher_id = t.id AND ${PAYMENT_WEEK_SQL("p")} = ? AND p.voided_at IS NULL), 0) AS registeredWeekCents
       FROM teachers t WHERE t.active = 1 ORDER BY partner, t.name`,
    ).bind(mon),
    db.prepare(
      `SELECT k.id, k.teacher_id AS teacherId, k.class_date AS date, k.class_time AS time, k.cancelled, k.people, k.pay_cents AS payCents,
              k.pay_custom AS custom, k.note, k.schedule_id AS scheduleId, k.day_plan_id AS planId, src.name AS client
       FROM teacher_classes k LEFT JOIN income_sources src ON src.id = k.source_id
       WHERE k.voided_at IS NULL AND k.class_date BETWEEN ? AND ? ORDER BY k.class_time`,
    ).bind(mon, sun),
    // Earned after this week: payments cover the oldest classes first, so what is
    // owed beyond this amount belongs to this week or earlier ones.
    db.prepare(
      `SELECT teacher_id AS teacherId, SUM(cents) AS cents FROM (
         SELECT teacher_id, pay_cents AS cents FROM teacher_classes WHERE voided_at IS NULL AND class_date > ?1
         UNION ALL SELECT teacher_id, amount_cents FROM teacher_extras WHERE voided_at IS NULL AND extra_date > ?1
       ) GROUP BY teacher_id`,
    ).bind(sun),
    db.prepare("SELECT s.id, s.weekday, s.teacher_id AS teacherId, s.class_time AS time, s.class_name AS name, s.starts_on AS startsOn, s.ends_on AS endsOn, src.name AS client FROM class_schedule s LEFT JOIN income_sources src ON src.id = s.source_id WHERE s.active = 1"),
    db.prepare("SELECT schedule_id AS scheduleId, class_date AS date, teacher_id AS teacherId FROM class_day_plan WHERE kind = 'override' AND voided_at IS NULL AND class_date BETWEEN ? AND ?").bind(mon, sun),
    db.prepare("SELECT id, class_date AS date, class_time AS time, class_name AS name, teacher_id AS teacherId FROM class_day_plan WHERE kind = 'extra' AND voided_at IS NULL AND class_date BETWEEN ? AND ?").bind(mon, sun),
    db.prepare(
      `SELECT p.id, p.teacher_id AS teacherId, t.name AS teacher, p.paid_on AS date, p.amount_cents AS amountCents, p.method, p.paid_from AS paidFrom, p.week_start AS weekStart
       FROM teacher_payments p JOIN teachers t ON t.id = p.teacher_id WHERE p.voided_at IS NULL ORDER BY p.created_at DESC LIMIT 12`,
    ),
    // Money owed that is not a class: bonuses, extra work, a difference paid on purpose.
    db.prepare("SELECT id, teacher_id AS teacherId, extra_date AS date, amount_cents AS amountCents, concept FROM teacher_extras WHERE voided_at IS NULL AND extra_date BETWEEN ? AND ? ORDER BY created_at").bind(mon, sun),
    db.prepare(PAYMENT_REVIEW_SQL).bind(sun),
  ]);
  type K = { id: string; teacherId: string; date: string; time: string | null; cancelled: number; people: number | null; payCents: number; custom: number; note: string | null; scheduleId: string | null; planId: string | null; client: string | null };
  type X = { id: string; teacherId: string; date: string; amountCents: number; concept: string };
  const recorded = classes.results as K[];
  const done = new Set(recorded.flatMap((k) => [k.scheduleId ? `${k.scheduleId}|${k.date}` : "", k.planId ?? ""]).filter(Boolean));
  const override = new Map((overrides.results as { scheduleId: string; date: string; teacherId: string }[]).map((o) => [`${o.scheduleId}|${o.date}`, o.teacherId]));
  const laterBy = new Map((later.results as { teacherId: string; cents: number }[]).map((p) => [p.teacherId, p.cents]));
  // Keep all uncovered slots, even when no active teacher owns them on the board.
  const pending = days.flatMap((day) => {
    const wd = ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const fromTimetable = (slots.results as { id: string; weekday: number; teacherId: string; time: string; name: string | null; client: string | null; startsOn: string | null; endsOn: string | null }[])
      .filter((s) => s.weekday === wd && (!s.startsOn || s.startsOn <= day) && (!s.endsOn || s.endsOn >= day) && !done.has(`${s.id}|${day}`))
      .map(({ id, time, name, client, teacherId }) => ({ id, date: day, time, name, client, teacherId: override.get(`${id}|${day}`) ?? teacherId }));
    const fromExtras = (extras.results as { id: string; date: string; time: string; name: string | null; teacherId: string }[])
      .filter((x) => x.date === day && !done.has(x.id)).map((x) => ({ ...x, client: null }));
    return [...fromTimetable, ...fromExtras].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  });
  type T = { id: string; name: string; scheme: string; rateCents: number | null; partner: number; owedCents: number; balanceFrom: string; lastMethod: string | null; lastPaidFrom: string | null; registeredWeekCents: number };
  const activeIds = new Set((teachers.results as T[]).map((t) => t.id));
  const unassigned = pending.filter((p) => !activeIds.has(p.teacherId)).map(({ id, date, time, name }) => ({ id, date, time, name }));
  const studioAccount = await db.prepare("SELECT name FROM money_accounts WHERE id = 'acc-slou'").first<{ name: string }>();
  const weekPayOn = await payDayOf(db, mon, sun, today);
  const rows = (teachers.results as T[]).map((t) => {
    const perDay = days.map((day) => {
      const mine = recorded.filter((k) => k.teacherId === t.id && k.date === day);
      const bonus = (added.results as X[]).filter((x) => x.teacherId === t.id && x.date === day);
      const open = pending.filter((p) => p.date === day && p.teacherId === t.id);
      return {
        date: day,
        classes: mine.filter((k) => !k.cancelled).length,
        cancelled: mine.filter((k) => k.cancelled).length,
        people: mine.reduce((n, k) => n + (k.people ?? 0), 0),
        cents: mine.reduce((n, k) => n + k.payCents, 0) + bonus.reduce((n, x) => x.amountCents + n, 0),
        upcoming: day >= today ? open.length : 0,
        unrecorded: day < today ? open.length : 0,
        // Each class with why it pays what it pays; then the ones not recorded yet;
        // then what she is owed that day that is not a class.
        items: [
          ...[
            ...mine.map((k) => ({ id: k.id, kind: "class", time: k.time, people: k.people, cancelled: !!k.cancelled, payCents: k.payCents, custom: !!k.custom, note: k.note, client: k.client, recorded: true })),
            ...open.map((o) => ({ id: null, kind: "class", time: o.time, people: null, cancelled: false, payCents: 0, custom: false, note: null, client: o.client, recorded: false })),
          ].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? "")),
          ...bonus.map((x) => ({ id: x.id, kind: "extra", time: null, people: null, cancelled: false, payCents: x.amountCents, custom: true, note: x.concept, client: null, recorded: true })),
        ],
      };
    });
    const weekCents = perDay.reduce((n, d) => n + d.cents, 0);
    // Days before her balance_from were settled outside the app.
    const countedCents = perDay.filter((d) => d.date >= t.balanceFrom).reduce((n, d) => n + d.cents, 0);
    const owedUpToWeek = Math.max(0, t.owedCents - (laterBy.get(t.id) ?? 0));
    const pendingCents = Math.min(countedCents, owedUpToWeek);
    // Paid beyond everything she has earned so far: an advance, shown instead of lost.
    const creditCents = Math.max(0, -t.owedCents);
    const earlierCents = owedUpToWeek - pendingCents;
    const dueCents = pendingCents + earlierCents;
    // Each teacher is paid on her own last class day of the week (never a future date).
    const classDays = perDay.filter((d) => d.classes > 0 || d.upcoming > 0 || d.unrecorded > 0);
    const taughtDays = perDay.filter((d) => d.classes > 0 || d.cents > 0);
    const lastClassDay = classDays.at(-1)?.date ?? taughtDays.at(-1)?.date ?? null;
    const lastTaughtDay = taughtDays.at(-1)?.date ?? null;
    const futureUpcoming = perDay.filter((d) => d.date > today).reduce((n, d) => n + d.upcoming, 0);
    const todayUpcoming = perDay.find((d) => d.date === today)?.upcoming ?? 0;
    const payOn = lastTaughtDay && lastTaughtDay <= today
      ? lastTaughtDay
      : lastClassDay && lastClassDay <= today
        ? lastClassDay
        : weekPayOn;
    let payState: TeacherPayState = "idle";
    let payRank = 5;
    if (!t.partner) {
      if (dueCents > 0) {
        if (earlierCents > 0 || (lastClassDay !== null && lastClassDay < today && futureUpcoming === 0)) {
          payState = "overdue";
          payRank = 0;
        } else if (lastClassDay === today && futureUpcoming === 0 && todayUpcoming === 0) {
          payState = "due_today";
          payRank = 1;
        } else if (lastClassDay === today && futureUpcoming === 0) {
          payState = "today_last";
          payRank = 2;
        } else {
          payState = "in_progress";
          payRank = 3;
        }
      } else if (weekCents > 0 || t.registeredWeekCents > 0) {
        payState = "paid";
        payRank = 4;
      }
    }
    return {
      id: t.id, name: t.name, partner: !!t.partner, scheme: t.scheme, perClassCents: t.scheme === "per_class_flat" ? t.rateCents : null,
      days: perDay, weekCents, paidCents: weekCents - pendingCents + creditCents, pendingCents, creditCents,
      registeredWeekCents: t.registeredWeekCents,
      // What she is still owed from weeks before this one.
      earlierCents,
      upcoming: perDay.reduce((n, d) => n + d.upcoming, 0),
      lastClassDay, payOn, payState, payRank,
      lastMethod: t.lastMethod ?? "transfer", lastPaidFrom: t.lastPaidFrom ?? studioAccount?.name ?? "",
    };
  });
  const tiers = await db.prepare("SELECT min_people AS minPeople, rate_cents AS rateCents FROM pay_tiers ORDER BY min_people").all();
  return { today, week: { start: mon, end: sun, days, payOn: weekPayOn }, teachers: rows, recent: recent.results, reviews: reviews.results, unassigned, tiers: tiers.results };
}

export { isMonth, shiftMonth, weekOf };

export function registerFinanceRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");

  // ---------- teachers ----------

  app.get("/admin/finance/teachers", admin, async (c) => {
    const month = monthOf(c);
    const db = c.env.DB;
    const [teachers, tiers, accounts] = await db.batch([
      db.prepare(
        `SELECT t.id, t.name, t.pay_scheme AS scheme, t.rate_cents AS rateCents, t.active, t.balance_from AS balanceFrom, t.birthday,
           (SELECT starts_on FROM teacher_pay_rules WHERE teacher_id = t.id ORDER BY starts_on DESC LIMIT 1) AS tiersFrom,
           (SELECT tiers_json FROM teacher_pay_rules WHERE teacher_id = t.id ORDER BY starts_on DESC LIMIT 1) AS tiersJson,
           COALESCE(m.classes, 0) AS classes, COALESCE(m.people, 0) AS people,
           COALESCE(m.earned, 0) + (SELECT COALESCE(SUM(x.amount_cents), 0) FROM teacher_extras x
             WHERE x.teacher_id = t.id AND x.voided_at IS NULL AND substr(x.extra_date, 1, 7) = ?1) AS earnedCents,
           COALESCE(p.paid, 0) AS paidCents,
           ${OWED_SQL} AS owedCents,
           CASE WHEN ${UNPAID} THEN (SELECT COALESCE(SUM(${STANDARD_PAY_SQL("k")}), 0) FROM teacher_classes k
             WHERE k.teacher_id = t.id AND k.voided_at IS NULL AND substr(k.class_date, 1, 7) = ?1) END AS savedCents,
           CASE WHEN ${UNPAID} THEN (SELECT COALESCE(SUM(${STANDARD_PAY_SQL("k")}), 0) FROM teacher_classes k
             WHERE k.teacher_id = t.id AND k.voided_at IS NULL) END AS savedAllCents
         FROM teachers t
         LEFT JOIN (SELECT teacher_id, SUM(1 - cancelled) classes, SUM(COALESCE(people, 0)) people, SUM(pay_cents) earned
                    FROM teacher_classes WHERE voided_at IS NULL AND substr(class_date, 1, 7) = ?1 GROUP BY teacher_id) m ON m.teacher_id = t.id
         LEFT JOIN (SELECT teacher_id, SUM(amount_cents) paid
                    FROM teacher_payments WHERE voided_at IS NULL AND substr(paid_on, 1, 7) = ?1 GROUP BY teacher_id) p ON p.teacher_id = t.id
         ORDER BY t.active DESC, t.name`,
      ).bind(month),
      db.prepare("SELECT min_people AS minPeople, rate_cents AS rateCents FROM pay_tiers ORDER BY min_people"),
      accountsQuery(c),
    ]);
    return c.json({ month, today: localToday(c.env), teachers: teachers.results.map((row) => {
      const { tiersJson, ...teacher } = row as Record<string, unknown>;
      return { ...teacher, tiers: typeof tiersJson === "string" ? JSON.parse(tiersJson) : null };
    }), tiers: tiers.results, accounts: accountNames(accounts.results) });
  });

  app.post("/admin/finance/teachers", admin, async (c) => {
    const b = await c.req.json<TeacherChange>();
    const ruleError = payRuleError(b); if (ruleError) return bad(c, ruleError);
    const name = text(b.name, 40);
    if (b.balanceFrom !== undefined && b.balanceFrom !== "0000-01-01" && !isDate(b.balanceFrom)) return bad(c, "invalid_date");
    if (b.birthday !== undefined && !validBirthday(b.birthday)) return bad(c, "invalid_birthday");
    const scheme = SCHEMES.find((s) => s === b.scheme);
    if (!name) return bad(c, "invalid_name");
    if (!scheme) return bad(c, "invalid_scheme");
    // A flat rate of $0 is a partner who teaches without pay; weekly pay must be positive.
    if (scheme !== "per_class_tiered" && !isCents(b.rateCents, scheme === "per_class_flat" ? 0 : 1)) return bad(c, "invalid_rate");
    const id = crypto.randomUUID();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("INSERT INTO teachers (id, name, pay_scheme, rate_cents, balance_from, birthday, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(id, name, scheme, scheme === "per_class_tiered" ? null : b.rateCents, b.balanceFrom ?? "0000-01-01", b.birthday ?? null, c.get("user").id, now()),
        ...(b.tiers !== undefined ? [payRuleStatement(c, id, b)] : []),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e))) return bad(c, "teacher_exists", 409);
      throw e;
    }
    return c.json({ id });
  });

  // Dated attendance rules and automatic class amounts change atomically; payments and manual amounts stay intact.
  app.patch("/admin/finance/teachers/:id", admin, async (c) => {
    const cur = await c.env.DB.prepare("SELECT * FROM teachers WHERE id = ?").bind(c.req.param("id")).first<TeacherRow>();
    if (!cur) return bad(c, "teacher_not_found", 404);
    const b = await c.req.json<TeacherChange>();
    const ruleError = payRuleError(b); if (ruleError) return bad(c, ruleError);
    if (b.balanceFrom !== undefined && b.balanceFrom !== "0000-01-01" && !isDate(b.balanceFrom)) return bad(c, "invalid_date");
    if (b.birthday !== undefined && !validBirthday(b.birthday)) return bad(c, "invalid_birthday");
    const name = b.name === undefined ? cur.name : text(b.name, 40);
    const scheme = b.scheme === undefined ? cur.pay_scheme : SCHEMES.find((s) => s === b.scheme);
    if (!name) return bad(c, "invalid_name");
    if (!scheme) return bad(c, "invalid_scheme");
    const rate = scheme === "per_class_tiered" ? null : b.rateCents === undefined ? cur.rate_cents : b.rateCents;
    if (scheme !== "per_class_tiered" && !isCents(rate, scheme === "per_class_flat" ? 0 : 1)) return bad(c, "invalid_rate");
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE teachers SET name = ?, pay_scheme = ?, rate_cents = ?, active = ?, balance_from = ? WHERE id = ?")
          .bind(name, scheme, rate, b.active === undefined ? cur.active : b.active ? 1 : 0, b.balanceFrom ?? cur.balance_from, cur.id),
        ...(b.birthday !== undefined ? [c.env.DB.prepare("UPDATE teachers SET birthday = ? WHERE id = ?").bind(b.birthday, cur.id)] : []),
        ...(b.tiers !== undefined ? [payRuleStatement(c, cur.id, b)] : []),
        ...(scheme === "per_class_tiered" && b.tiers !== undefined ? [repriceAttendanceStatement(c.env.DB, cur.id, b.tiersFrom!)] : []),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e))) return bad(c, "teacher_exists", 409);
      throw e;
    }
    return c.json({ ok: true });
  });

  app.delete("/admin/finance/teachers/:id", admin, async (c) => {
    const id = c.req.param("id"), db = c.env.DB;
    // Include voided history and inactive assignments; neither is disposable.
    try {
      const result = await db.prepare(`DELETE FROM teachers WHERE id = ?1
        AND NOT EXISTS (SELECT 1 FROM teacher_classes WHERE teacher_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM teacher_payments WHERE teacher_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM teacher_extras WHERE teacher_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM class_schedule WHERE teacher_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM class_day_plan WHERE teacher_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM teacher_access WHERE teacher_id = ?1)`).bind(id).run();
      if (result.meta.changes) return c.json({ ok: true });
    } catch (e) {
      if (/FOREIGN KEY/i.test(String(e))) return bad(c, "teacher_linked", 409);
      throw e;
    }
    const exists = await db.prepare("SELECT 1 FROM teachers WHERE id = ?").bind(id).first();
    return bad(c, exists ? "teacher_linked" : "teacher_not_found", exists ? 409 : 404);
  });

  app.put("/admin/finance/tiers", admin, async (c) => {
    const { tiers } = await c.req.json<{ tiers?: { minPeople: number; rateCents: number }[] }>();
    if (!Array.isArray(tiers) || tiers.length === 0 || tiers.length > 10) return bad(c, "invalid_tiers");
    const mins = new Set<number>();
    for (const t of tiers) {
      if (!Number.isInteger(t.minPeople) || t.minPeople < 0 || t.minPeople > 100 || mins.has(t.minPeople) || !isCents(t.rateCents)) return bad(c, "invalid_tiers");
      mins.add(t.minPeople);
    }
    if (!mins.has(0)) return bad(c, "tiers_need_zero");
    const db = c.env.DB;
    await db.batch([
      db.prepare("DELETE FROM pay_tiers"),
      ...tiers.map((t) => db.prepare("INSERT INTO pay_tiers (min_people, rate_cents) VALUES (?, ?)").bind(t.minPeople, t.rateCents)),
    ]);
    return c.json({ ok: true });
  });

  // ---------- classes taught ----------

  app.get("/admin/finance/classes", admin, async (c) => {
    const month = monthOf(c);
    const teacherId = c.req.query("teacherId") ?? "";
    const { results } = await c.env.DB.prepare(
      `SELECT k.id, k.teacher_id AS teacherId, t.name AS teacher, k.class_date AS date, k.class_time AS time, k.people,
              k.pay_cents AS payCents, k.note, k.cancelled, k.voided_at AS voidedAt
       FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
       WHERE substr(k.class_date, 1, 7) = ? AND (? = '' OR k.teacher_id = ?)
       ORDER BY k.class_date DESC, k.class_time DESC LIMIT 500`,
    )
      .bind(month, teacherId, teacherId)
      .all();
    return c.json({ month, classes: results });
  });

  app.post("/admin/finance/classes", admin, async (c) => {
    const r = await recordClass(c, await c.req.json());
    return "error" in r ? bad(c, r.error, r.status) : c.json(r);
  });

  // A specific amount for a class already recorded ("le pagué $400 por esa clase").
  // payCents null goes back to what the tiers or the flat rate say.
  app.post("/admin/finance/classes/:id/pay", admin, async (c) => {
    const b = await c.req.json<{ payCents?: number | null; note?: string }>();
    const db = c.env.DB;
    const k = await db.prepare(
      `SELECT k.teacher_id AS teacherId, k.class_date AS date, k.people, k.cancelled, t.pay_scheme AS scheme, t.rate_cents AS rateCents FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
       WHERE k.id = ? AND k.voided_at IS NULL`,
    ).bind(c.req.param("id")).first<{ teacherId: string; date: string; people: number | null; cancelled: number; scheme: string; rateCents: number | null }>();
    if (!k) return bad(c, "not_found", 404);
    if (k.cancelled) return bad(c, "class_cancelled", 409);
    let pay: number;
    if (b.payCents == null) {
      if (k.scheme === "weekly_fixed") return bad(c, "invalid_amount");
      pay = k.scheme === "per_class_flat" ? k.rateCents ?? 0 : await attendancePay(db, k.teacherId, k.date, k.people ?? 0);
    } else if (isCents(b.payCents)) {
      pay = b.payCents;
    } else {
      return bad(c, "invalid_amount");
    }
    await db.prepare("UPDATE teacher_classes SET pay_cents = ?, pay_custom = ?, note = COALESCE(?, note) WHERE id = ?")
      .bind(pay, b.payCents == null ? 0 : 1, optText(b.note, 200), c.req.param("id")).run();
    return c.json({ ok: true, payCents: pay });
  });

  app.post("/admin/finance/classes/:id/void", admin, async (c) => {
    const ok = await voidClass(c, c.req.param("id"), true);
    return ok ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  app.post("/admin/finance/classes/:id/restore", admin, async (c) => {
    const ok = await restoreClass(c, c.req.param("id"), true);
    return ok ? c.json({ ok: true }) : bad(c, "cannot_restore", 409);
  });

  // ---------- weekly timetable ----------

  app.get("/admin/finance/schedule", admin, async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT s.id, s.teacher_id AS teacherId, t.name AS teacher, s.weekday, s.class_time AS time, s.source_id AS sourceId, src.name AS client,
              s.starts_on AS startsOn, s.ends_on AS endsOn, s.class_name AS className, s.class_type_id AS classTypeId, s.platform_caps AS platformCaps
       FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id LEFT JOIN income_sources src ON src.id = s.source_id
       WHERE s.active = 1 AND (s.ends_on IS NULL OR s.ends_on >= ?) ORDER BY s.weekday, s.class_time, t.name`,
    ).bind(localToday(c.env)).all();
    const clients = await c.env.DB.prepare(
      `SELECT s.id, s.name, COALESCE(${classGroupRateSQL("?1")}, 0) AS classRateCents FROM income_sources s WHERE s.active = 1 AND s.class_rate_cents IS NOT NULL ORDER BY s.name`,
    ).bind(localToday(c.env)).all();
    const [display, catalogs] = await Promise.all([
      c.env.DB.prepare("SELECT value FROM studio_settings WHERE key = ?").bind(TIMETABLE_DISPLAY_HOURS).first<{ value: string }>(),
      classCatalogs(c.env),
    ]);
    return c.json({ slots: results, clients: clients.results, catalogs, displayHours: display ? JSON.parse(display.value) as string[] : [] });
  });

  app.put("/admin/finance/schedule/display-hours", admin, async (c) => {
    const body = await c.req.json<{ hours?: unknown }>().catch(() => null);
    const hours = body?.hours;
    if (!Array.isArray(hours) || hours.length > 300 || hours.some((hour) => typeof hour !== "string" || !/^(?:06|1[2-6]|21):[0-5]\d$/.test(hour))) {
      return bad(c, "invalid_time");
    }
    const displayHours = [...new Set<string>(hours)].sort();
    await c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(TIMETABLE_DISPLAY_HOURS, JSON.stringify(displayHours)).run();
    return c.json({ displayHours });
  });

  app.post("/admin/finance/schedule", admin, async (c) => {
    const b = await c.req.json<{ teacherId?: string; weekdays?: number[]; time?: string; times?: string[]; classTypeId?: string; sourceId?: string | null; startsOn?: string | null }>();
    if (b.startsOn != null && !isDate(b.startsOn)) return bad(c, "invalid_date");
    const client = await classClient(c, b.sourceId);
    if (client === false) return bad(c, "source_not_found", 404);
    const teacher = b.teacherId ? await c.env.DB.prepare("SELECT id FROM teachers WHERE id = ? AND active = 1").bind(b.teacherId).first() : null;
    if (!teacher) return bad(c, "teacher_not_found", 404);
    const days = Array.isArray(b.weekdays) ? [...new Set(b.weekdays)] : [];
    if (!days.length || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return bad(c, "invalid_weekday");
    const times = [...new Set(Array.isArray(b.times) ? b.times : b.time ? [b.time] : [])];
    if (!times.length || times.length > 24 || times.some((t) => typeof t !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return bad(c, "invalid_time");
    const classType = await resolveClassType(c.env, b.classTypeId);
    if (!classType) return bad(c, "invalid_class_type");
    // Every day x hour combination in one statement (D1 counts each batch statement as a query).
    const combos = days.flatMap((d) => times.map((t) => ({ id: crypto.randomUUID(), d, t })));
    // One class per hour in the studio.
    const taken = await c.env.DB.prepare(
      `SELECT t.name FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id JOIN json_each(?1) j ON s.weekday = j.value ->> 'd' AND s.class_time = j.value ->> 't'
       WHERE s.active = 1 AND s.teacher_id <> ?2 AND (s.ends_on IS NULL OR s.ends_on >= ?3) LIMIT 1`,
    ).bind(JSON.stringify(combos), b.teacherId, b.startsOn ?? localToday(c.env)).first<{ name: string }>();
    if (taken) return c.json({ error: "slot_taken", teacher: taken.name }, 409);
    const res = await c.env.DB.prepare(
      `INSERT INTO class_schedule (id, teacher_id, weekday, class_time, source_id, starts_on, created_at, class_type_id)
       SELECT j.value ->> 'id', ?1, j.value ->> 'd', j.value ->> 't', ?4, ?5, ?2, ?6 FROM json_each(?3) j
       WHERE NOT EXISTS (SELECT 1 FROM class_schedule s WHERE s.active = 1 AND s.teacher_id = ?1 AND s.weekday = j.value ->> 'd' AND s.class_time = j.value ->> 't') RETURNING id`,
    ).bind(b.teacherId, now(), JSON.stringify(combos), client, b.startsOn ?? null, classType.id).all();
    return c.json({ ok: true, added: res.results.length });
  });

  // Mark an existing slot as a client's class (or back to the studio's own).
  // Classes already recorded keep the group they were recorded with.
  app.patch("/admin/finance/schedule/:id", admin, async (c) => {
    const b = await c.req.json<{ sourceId?: string | null }>();
    const client = await classClient(c, b.sourceId);
    if (client === false) return bad(c, "source_not_found", 404);
    const res = await c.env.DB.prepare("UPDATE class_schedule SET source_id = ? WHERE id = ? AND active = 1").bind(client, c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  // Drag and drop in the timetable: move a class to another day or hour and/or
  // give it to another teacher, from `from` on (default today). A slot that never
  // had a class recorded changes in place today; otherwise it ends the day before
  // `from` and a new slot takes over, so past classes keep the slot they were given in.
  app.post("/admin/finance/schedule/:id/move", admin, async (c) => {
    const b = await c.req.json<{ weekday?: number; time?: string; teacherId?: string; from?: string | null }>();
    const db = c.env.DB;
    const cur = await db.prepare("SELECT * FROM class_schedule WHERE id = ? AND active = 1").bind(c.req.param("id"))
      .first<{ id: string; teacher_id: string; weekday: number; class_time: string; source_id: string | null; starts_on: string | null; ends_on: string | null; class_type_id: string; class_name: string | null; platform_caps: string | null }>();
    if (!cur) return bad(c, "not_found", 404);
    const today = localToday(c.env);
    const from = b.from == null || b.from === "" ? today : b.from;
    if (!isDate(from) || from < today) return bad(c, "invalid_date");
    const weekday = b.weekday ?? cur.weekday, time = b.time ?? cur.class_time, teacherId = b.teacherId ?? cur.teacher_id;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return bad(c, "invalid_weekday");
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return bad(c, "invalid_time");
    if (teacherId !== cur.teacher_id && !(await db.prepare("SELECT 1 FROM teachers WHERE id = ? AND active = 1").bind(teacherId).first())) return bad(c, "teacher_not_found", 404);
    if (weekday === cur.weekday && time === cur.class_time && teacherId === cur.teacher_id) return c.json({ ok: true, changed: false });
    // One class per hour in the studio: the target cell must be free on that date.
    const taken = await db.prepare(
      `SELECT t.name FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id
       WHERE s.active = 1 AND s.id <> ?1 AND s.weekday = ?2 AND s.class_time = ?3 AND (s.ends_on IS NULL OR s.ends_on >= ?4)`,
    ).bind(cur.id, weekday, time, from).first<{ name: string }>();
    if (taken) return c.json({ error: "slot_taken", teacher: taken.name }, 409);
    const recorded = await db.prepare("SELECT 1 FROM teacher_classes WHERE schedule_id = ? LIMIT 1").bind(cur.id).first();
    const startsLater = cur.starts_on && cur.starts_on >= from;
    // In place when nothing before `from` depends on the old version: no class
    // recorded and the change is for today, or the slot itself starts on or after it.
    if ((!recorded && from === today) || startsLater) {
      await db.prepare("UPDATE class_schedule SET weekday = ?, class_time = ?, teacher_id = ? WHERE id = ?")
        .bind(weekday, time, teacherId, cur.id).run();
      return c.json({ ok: true, changed: true, id: cur.id });
    }
    const lastDay = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const id = crypto.randomUUID();
    await db.batch([
      db.prepare("UPDATE class_schedule SET ends_on = ? WHERE id = ?").bind(lastDay, cur.id),
      db.prepare("INSERT INTO class_schedule (id, teacher_id, weekday, class_time, source_id, starts_on, ends_on, created_at, class_type_id, platform_caps) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, teacherId, weekday, time, cur.source_id, from, cur.ends_on, now(), cur.class_type_id, cur.platform_caps),
    ]);
    return c.json({ ok: true, changed: true, id });
  });

  // Removing a slot keeps the classes already recorded from it. With `lastDay`
  // it stays until that date (a teacher who leaves at the end of the month).
  app.post("/admin/finance/schedule/:id/remove", admin, async (c) => {
    const b = await c.req.json<{ lastDay?: string }>().catch(() => ({}) as { lastDay?: string });
    if (b.lastDay != null && !isDate(b.lastDay)) return bad(c, "invalid_date");
    const res = await (b.lastDay
      ? c.env.DB.prepare("UPDATE class_schedule SET ends_on = ? WHERE id = ? AND active = 1").bind(b.lastDay, c.req.param("id"))
      : c.env.DB.prepare("UPDATE class_schedule SET active = 0 WHERE id = ? AND active = 1").bind(c.req.param("id"))
    ).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  // ---------- payments to teachers ----------

  app.get("/admin/finance/payments", admin, async (c) => {
    const month = monthOf(c);
    const { results } = await c.env.DB.prepare(
      `SELECT p.id, p.teacher_id AS teacherId, t.name AS teacher, p.paid_on AS date, p.amount_cents AS amountCents,
              p.method, p.paid_from AS paidFrom, ${PAYMENT_WEEK_SQL("p")} AS weekStart, p.note, p.voided_at AS voidedAt
       FROM teacher_payments p JOIN teachers t ON t.id = p.teacher_id
       WHERE substr(p.paid_on, 1, 7) = ? ORDER BY p.paid_on DESC, p.created_at DESC`,
    )
      .bind(month)
      .all();
    return c.json({ month, payments: results });
  });

  app.post("/admin/finance/payments", admin, async (c) => {
    const b = await c.req.json<{ teacherId?: string; date?: string; amountCents?: number; method?: string; paidFrom?: string; note?: string }>();
    const teacher = b.teacherId ? await c.env.DB.prepare("SELECT id FROM teachers WHERE id = ?").bind(b.teacherId).first() : null;
    if (!teacher) return bad(c, "teacher_not_found", 404);
    if (!isDate(b.date)) return bad(c, "invalid_date");
    if (!isCents(b.amountCents, 1)) return bad(c, "invalid_amount");
    const method = METHODS.find((m) => m === b.method);
    if (!method) return bad(c, "invalid_method");
    const paidFrom = text(b.paidFrom, 40);
    if (!paidFrom) return bad(c, "invalid_paid_from");
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO teacher_payments (id, teacher_id, paid_on, amount_cents, method, paid_from, note, week_start, created_by, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ${ACCOUNT_NAME_SQL("?6")}, ?7, ?8, ?9, ?10)`,
    )
      .bind(id, b.teacherId, b.date, b.amountCents, method, paidFrom, optText(b.note, 200), weekOf(b.date!)[0], c.get("user").id, now())
      .run();
    return c.json({ id });
  });

  // Money a teacher is owed that is not a class: a bonus, extra work, or the
  // difference when she was paid more on purpose. It adds to what she earned.
  app.post("/admin/finance/extras", admin, async (c) => {
    const b = await c.req.json<{ teacherId?: string; date?: string; amountCents?: number; concept?: string }>();
    const teacher = b.teacherId ? await c.env.DB.prepare("SELECT id FROM teachers WHERE id = ?").bind(b.teacherId).first() : null;
    if (!teacher) return bad(c, "teacher_not_found", 404);
    if (!isDate(b.date)) return bad(c, "invalid_date");
    if (!isCents(b.amountCents, 1)) return bad(c, "invalid_amount");
    const concept = text(b.concept, 80);
    if (!concept) return bad(c, "invalid_concept");
    const id = crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO teacher_extras (id, teacher_id, extra_date, amount_cents, concept, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, b.teacherId, b.date, b.amountCents, concept, c.get("user").id, now()).run();
    return c.json({ id });
  });

  // ---------- payroll: the "Pagar maestras" weekly board ----------
  // Teachers are paid at the end of each week (Mon–Sun). For the chosen week:
  // every active teacher, what each day generated (recorded classes) and what is
  // still to come (timetable + saved changes + extras), the week's total, what was
  // already paid for that week, and any balance left from earlier weeks.
  app.get("/admin/finance/payroll", admin, async (c) => {
    const db = c.env.DB;
    const today = localToday(c.env);
    const scenarios = c.req.query("scenarios");
    if (scenarios !== undefined) return readPayrollScenarios(c, scenarios);
    const selectedWeek = c.req.query("week");
    const projection = c.req.query("projection");
    if (projection !== undefined) {
      if (!isMonth(projection) || !isPayrollDate(selectedWeek)) return bad(c, "invalid_date");
      const [mon, sun] = weekOf(selectedWeek);
      if (!mon.startsWith(projection) && !sun.startsWith(projection)) return bad(c, "invalid_date");
      c.header("Cache-Control", "no-store");
      if (c.req.query("compare") === "1") {
        const defaultPeople = parseDefaultPeople(c.req.query("defaultPeople"));
        if (defaultPeople === null) return bad(c, "invalid_payroll_scenario");
        const saved = await payrollScenariosForWeek(db, c.get("user").id, mon);
        return c.json(await comparePayrollScenarios(c.env, projection, mon, sun, saved, defaultPeople));
      }
      const result = await payrollProjection(
        c.env,
        projection,
        mon,
        sun,
        c.req.query("edits"),
        c.req.query("allowStale") === "1",
        c.req.query("rates"),
        c.req.query("defaultPeople"),
      );
      return result ? c.json(result) : bad(c, "invalid_payroll_scenario");
    }
    return c.json(await payrollWeekBoard(db, today, selectedWeek));
  });

  // A scenario writes only to its own table. Payments still go through the payment routes.
  app.post("/admin/finance/payroll", admin, savePayrollScenario);

  // Several payments in one go ("Pagar a todas"), one statement; returns their ids for "Deshacer".
  app.post("/admin/finance/payments/batch", admin, async (c) => {
    const b = await c.req.json<{ date?: string; weekStart?: string; payments?: { teacherId?: string; amountCents?: number; method?: string; paidFrom?: string; note?: string; date?: string }[] }>();
    const today = localToday(c.env);
    // A payment already made: any past day, never a future one.
    if (b.date !== undefined && (!isDate(b.date) || b.date > today)) return bad(c, "invalid_date");
    // The week it settles: the one chosen on the board, else the week of the payment.
    const [weekStart, weekEnd] = weekOf(isDate(b.weekStart) ? b.weekStart : b.date ?? today);
    // Without a day, the week's usual pay day (its last day with classes).
    const date = b.date ?? await payDayOf(c.env.DB, weekStart, weekEnd, today);
    if (!Array.isArray(b.payments) || !b.payments.length || b.payments.length > 30) return bad(c, "invalid_amount");
    const rows = [];
    for (const p of b.payments) {
      const method = METHODS.find((m) => m === p.method);
      const paidFrom = text(p.paidFrom, 40);
      if (p.date !== undefined && (!isDate(p.date) || p.date > today)) return bad(c, "invalid_date");
      if (typeof p.teacherId !== "string" || !isCents(p.amountCents, 1) || !method || !paidFrom) return bad(c, "invalid_amount");
      rows.push({ id: crypto.randomUUID(), teacherId: p.teacherId, date: p.date ?? date, amountCents: p.amountCents, method, paidFrom, note: optText(p.note, 160) });
    }
    // All or nothing: check every teacher before writing a single payment.
    const ids = [...new Set(rows.map((r) => r.teacherId))];
    const found = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM teachers WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).first<{ n: number }>();
    if (found?.n !== ids.length) return bad(c, "teacher_not_found", 404);
    await c.env.DB.prepare(
      `INSERT INTO teacher_payments (id, teacher_id, paid_on, amount_cents, method, paid_from, note, week_start, created_by, created_at)
       SELECT j.value ->> 'id', j.value ->> 'teacherId', j.value ->> 'date', j.value ->> 'amountCents', j.value ->> 'method', ${ACCOUNT_NAME_SQL("(j.value ->> 'paidFrom')")}, j.value ->> 'note', ?, ?, ?
       FROM json_each(?) j`,
    ).bind(weekStart, c.get("user").id, now(), JSON.stringify(rows)).run();
    return c.json({ ids: rows.map((r) => r.id) });
  });

  // Undo of a one-tap or batch payment.
  app.post("/admin/finance/payments/void-batch", admin, async (c) => {
    const b = await c.req.json<{ ids?: string[] }>();
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 30) return bad(c, "not_found", 404);
    await c.env.DB.prepare("UPDATE teacher_payments SET voided_at = ? WHERE voided_at IS NULL AND id IN (SELECT value FROM json_each(?))")
      .bind(now(), JSON.stringify(b.ids)).run();
    return c.json({ ok: true });
  });

  // ---------- income ----------

  app.get("/admin/finance/income", admin, async (c) => {
    const month = monthOf(c);
    const db = c.env.DB;
    const [sources, entries, prev, inv, counterDays] = await db.batch([
      db.prepare(
        `SELECT s.id, s.name, s.kind, s.visit_rate_cents AS visitRateCents, s.visit_net_cents AS visitNetCents, s.pay_day AS payDay, CASE WHEN s.class_rate_cents IS NOT NULL THEN COALESCE(${classGroupRateSQL("?2")}, 0) END AS classRateCents, s.active,
                (SELECT COALESCE(SUM(CASE WHEN k.cancelled = 0 THEN COALESCE(${CLASS_GROUP_RATE_SQL}, 0) ELSE 0 END), 0) FROM teacher_classes k WHERE k.source_id = s.id AND k.voided_at IS NULL AND substr(k.class_date, 1, 7) = ?1) AS expectedCents,
                CASE WHEN s.class_rate_cents IS NOT NULL THEN (SELECT COUNT(*) FROM teacher_classes k
                  WHERE k.source_id = s.id AND k.voided_at IS NULL AND k.cancelled = 0 AND substr(k.class_date, 1, 7) = ?1) END AS classes
         FROM income_sources s ORDER BY s.kind DESC, s.name`,
      ).bind(month, localToday(c.env)),
      db.prepare(
        `SELECT e.id, e.source_id AS sourceId, s.name AS source, s.kind, e.period, e.received_on AS receivedOn, e.amount_cents AS amountCents,
                e.visits, e.note, e.voided_at AS voidedAt
         FROM income_entries e JOIN income_sources s ON s.id = e.source_id
         WHERE e.period = ? ORDER BY s.kind DESC, s.name, e.created_at`,
      ).bind(month),
      // Same month a year back is too sparse here; compare with the previous month.
      db.prepare(
        `SELECT source_id AS sourceId, SUM(amount_cents) AS amountCents FROM income_entries
         WHERE voided_at IS NULL AND period = ? GROUP BY source_id`,
      ).bind(shiftMonth(month, -1)),
      // The month's invoices: issued for it, collected in it, or still open from before.
      db.prepare(`${INVOICE_SQL} AND (i.period = ?1 OR substr(i.paid_on, 1, 7) = ?1 OR (i.paid_on IS NULL AND i.period < ?1))
                  ORDER BY COALESCE(i.paid_on, i.issued_on), i.created_at`).bind(month),
      // Front Desk: each day's sales, already summed into income by the sale itself.
      db.prepare(
        `SELECT strftime('%Y-%m-%d', s.created_at, '${tz(c.env)}') AS day, COUNT(DISTINCT s.id) AS sales, SUM(i.qty * i.unit_price_cents) AS cents
         FROM sale_items i JOIN sales s ON s.id = i.sale_id
         WHERE s.voided_at IS NULL AND strftime('%Y-%m', s.created_at, '${tz(c.env)}') = ? GROUP BY day ORDER BY day DESC`,
      ).bind(month),
    ]);
    const invoices = (inv.results as InvoiceRow[]).map(shapeInvoice);
    // Billing per platform: what was invoiced for the month, collected in it, still open.
    const byPlatform = new Map<string, { platform: string; sourceId: string | null; issuedCents: number; issued: number; collectedCents: number; collected: number; openCents: number; open: number; lastPaidOn: string | null }>();
    for (const r of invoices) {
      const p = byPlatform.get(r.platform) ?? { platform: r.platform, sourceId: r.sourceId, issuedCents: 0, issued: 0, collectedCents: 0, collected: 0, openCents: 0, open: 0, lastPaidOn: null };
      if (r.period === month) { p.issuedCents += r.totalCents; p.issued++; }
      if (r.paidOn?.startsWith(month)) { p.collectedCents += r.totalCents; p.collected++; if (!p.lastPaidOn || r.paidOn > p.lastPaidOn) p.lastPaidOn = r.paidOn; }
      if (!r.paidOn) { p.openCents += r.totalCents; p.open++; }
      byPlatform.set(r.platform, p);
    }
    const totals = await monthTotals(db, month, tz(c.env));
    return c.json({
      month, sources: sources.results, entries: entries.results, previous: prev.results,
      invoices, billing: [...byPlatform.values()].sort((a, b) => b.issuedCents + b.collectedCents - (a.issuedCents + a.collectedCents)),
      counter: counterDays.results, totals,
    });
  });

  app.post("/admin/finance/income", admin, async (c) => {
    const b = await c.req.json<{ sourceId?: string; period?: string; receivedOn?: string | null; amountCents?: number; visits?: number | null; note?: string }>();
    const source = b.sourceId ? await c.env.DB.prepare("SELECT id FROM income_sources WHERE id = ?").bind(b.sourceId).first() : null;
    if (!source) return bad(c, "source_not_found", 404);
    if (!isMonth(b.period)) return bad(c, "invalid_period");
    if (b.receivedOn && !isDate(b.receivedOn)) return bad(c, "invalid_date");
    if (!isCents(b.amountCents)) return bad(c, "invalid_amount");
    if (b.visits !== undefined && b.visits !== null && (!Number.isInteger(b.visits) || b.visits < 0)) return bad(c, "invalid_visits");
    // Fitune's month comes from its synced orders (fitune-sales.ts): typed again it would count twice.
    if (b.sourceId === FITUNE_SOURCE && (await fituneAutomatic(c.env.DB, b.period!))) return bad(c, "fitune_automatic", 409);
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO income_entries (id, source_id, period, received_on, amount_cents, visits, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, b.sourceId, b.period, b.receivedOn || null, b.amountCents, b.visits ?? null, optText(b.note, 200), c.get("user").id, now())
      .run();
    return c.json({ id });
  });

  // Per-visit rates: gross (with VAT, what the platform reports) and net (what it deposits).
  const visitRates = (b: { visitRateCents?: number | null; visitNetCents?: number | null }) => {
    for (const v of [b.visitRateCents, b.visitNetCents]) if (v !== undefined && v !== null && !isCents(v, 1)) return "invalid_rate";
    if (b.visitRateCents != null && b.visitNetCents != null && b.visitNetCents > b.visitRateCents) return "net_above_rate";
    return null;
  };

  app.post("/admin/finance/sources", admin, async (c) => {
    const b = await c.req.json<{ name?: string; kind?: string; visitRateCents?: number | null; visitNetCents?: number | null; classRateCents?: number | null }>();
    if (b.classRateCents !== undefined && b.classRateCents !== null && !isCents(b.classRateCents, 1)) return bad(c, "invalid_rate");
    const name = text(b.name, 40);
    if (!name) return bad(c, "invalid_name");
    if (b.kind !== "platform" && b.kind !== "other") return bad(c, "invalid_kind");
    const rateError = visitRates(b);
    if (rateError) return bad(c, rateError);
    const id = crypto.randomUUID();
    const res = await c.env.DB.prepare("INSERT INTO income_sources (id, name, kind, visit_rate_cents, visit_net_cents, class_rate_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(id, name, b.kind, b.visitRateCents ?? null, b.visitNetCents ?? null, b.classRateCents ?? null, now())
      .run();
    if (!res.meta.changes) return bad(c, "source_exists", 409);
    if (b.classRateCents != null) await c.env.DB.prepare("INSERT INTO class_group_rates (source_id, starts_on, rate_cents) VALUES (?, '0000-01-01', ?)").bind(id, b.classRateCents).run();
    return c.json({ id });
  });

  // Change a source's per-visit rates (null clears one). Only the estimate of
  // months not yet collected moves: recorded income keeps its amounts.
  app.patch("/admin/finance/sources/:id", admin, async (c) => {
    const b = await c.req.json<{ visitRateCents?: number | null; visitNetCents?: number | null; payDay?: number | null }>();
    const cur = await c.env.DB.prepare("SELECT visit_rate_cents AS visitRateCents, visit_net_cents AS visitNetCents, pay_day AS payDay FROM income_sources WHERE id = ?")
      .bind(c.req.param("id")).first<{ visitRateCents: number | null; visitNetCents: number | null; payDay: number | null }>();
    if (!cur) return bad(c, "source_not_found", 404);
    const next = {
      visitRateCents: b.visitRateCents === undefined ? cur.visitRateCents : b.visitRateCents,
      visitNetCents: b.visitNetCents === undefined ? cur.visitNetCents : b.visitNetCents,
    };
    const rateError = visitRates(next);
    if (rateError) return bad(c, rateError);
    // The day of the month, at the latest, it pays the month before (Resumen → Pagos del mes).
    const payDay = b.payDay === undefined ? cur.payDay : b.payDay;
    if (payDay !== null && !(Number.isInteger(payDay) && payDay >= 1 && payDay <= 28)) return bad(c, "invalid_day");
    await c.env.DB.prepare("UPDATE income_sources SET visit_rate_cents = ?, visit_net_cents = ?, pay_day = ? WHERE id = ?")
      .bind(next.visitRateCents, next.visitNetCents, payDay, c.req.param("id")).run();
    return c.json({ ok: true });
  });

  // ---------- expenses ----------

  app.get("/admin/finance/expenses", admin, async (c) => {
    const month = monthOf(c);
    // Optional filters on the month's movements, by catalog id.
    const categoryId = c.req.query("categoryId") || null;
    const accountId = c.req.query("accountId") || null;
    const db = c.env.DB;
    await autoExpenses(c);
    const [recurring, entries, categories, accounts] = await db.batch([
      db.prepare(
        `SELECT r.id, r.name, r.expected_cents AS expectedCents, r.active, r.auto_from AS autoFrom,
                r.every_months AS everyMonths, r.cycle_from AS cycleFrom, ${dueIn("?1")} AS due, r.due_day AS dueDay,
                r.category_id AS categoryId, ${FIXED_CATEGORY_SQL} AS category,
                r.account_id AS accountId, ${FIXED_ACCOUNT_SQL} AS paidFrom,
                ${unconfirmedIn("?1")} AS unconfirmedId,
                (SELECT MAX(e.spent_on) FROM expenses e WHERE e.recurring_id = r.id AND e.period = ?1 AND e.voided_at IS NULL) AS paidOn,
                (SELECT COALESCE(SUM(amount_cents), 0) FROM expenses e WHERE e.recurring_id = r.id AND e.period = ?1 AND e.voided_at IS NULL) AS paidCents,
                -- Paid for sure: rows entered by a person, or app-booked ones confirmed with a date.
                (SELECT COALESCE(SUM(amount_cents), 0) FROM expenses e WHERE e.recurring_id = r.id AND e.period = ?1 AND e.voided_at IS NULL
                   AND (e.spent_on IS NOT NULL OR COALESCE(e.note, '') <> '${AUTO_NOTE}')) AS settledCents,
                (SELECT amount_cents FROM expenses e WHERE e.recurring_id = r.id AND e.voided_at IS NULL AND e.period < ?1 ORDER BY e.period DESC LIMIT 1) AS lastCents
         FROM recurring_expenses r ORDER BY r.active DESC, r.name`,
      ).bind(month),
      db.prepare(
        `SELECT id, kind, recurring_id AS recurringId, category, category_id AS categoryId, concept, period, spent_on AS spentOn, amount_cents AS amountCents,
                paid_from AS paidFrom, account_id AS accountId, note, vat_cents AS vatCents, voided_at AS voidedAt
         FROM expenses WHERE period = ?1 AND (?2 IS NULL OR category_id = ?2) AND (?3 IS NULL OR account_id = ?3)
         ORDER BY kind, COALESCE(spent_on, period) DESC, created_at DESC`,
      ).bind(month, categoryId, accountId),
      db.prepare("SELECT id, name FROM expense_categories ORDER BY name"),
      db.prepare("SELECT id, name FROM money_accounts ORDER BY name"),
    ]);
    const accountRows = studioFirst(accounts.results as { id: string; name: string }[]);
    // Fixed costs: what the month should cost (each active one due this month, at
    // its expected amount or what it cost last time) against what is booked and
    // what is confirmed paid. The balance books fixed costs as Resumen does.
    type Rec = { active: number; due: number; expectedCents: number | null; lastCents: number | null; paidCents: number; settledCents: number };
    const recs = recurring.results as Rec[];
    const fixedExpected = recs.filter((r) => r.active && r.due).reduce((n, r) => n + Math.max(r.expectedCents ?? r.lastCents ?? 0, 0), 0);
    const fixedSettled = recs.reduce((n, r) => n + r.settledCents, 0);
    const fixedMissing = recs.filter((r) => r.active && r.due && !r.paidCents && !(r.expectedCents ?? r.lastCents)).length;
    const totals = await monthTotals(db, month, tz(c.env));
    return c.json({
      month,
      totals,
      fixed: {
        expectedCents: fixedExpected,
        bookedCents: totals.expenses.fixed,
        settledCents: fixedSettled,
        pendingCents: recs.filter((r) => r.active && r.due).reduce((n, r) => n + Math.max((r.expectedCents ?? r.lastCents ?? 0) - r.settledCents, 0), 0),
        withoutAmount: fixedMissing,
      },
      recurring: recurring.results,
      entries: entries.results,
      // Names only, for the app builds that predate the catalogs.
      categories: (categories.results as { name: string }[]).map((r) => r.name),
      accounts: accountRows.map((r) => r.name),
      defaultCategory: (categories.results as { id: string; name: string }[]).find((r) => r.id === "cat-fijos")?.name ?? "",
      catalog: { categories: categories.results, accounts: accountRows },
    });
  });

  // One form for every expense: a one-off purchase (category + concept), a
  // month of an existing fixed cost (recurringId), or a new fixed cost and its
  // first payment together (recurring: { name, auto }).
  app.post("/admin/finance/expenses", admin, async (c) => {
    const b = await c.req.json<{
      recurringId?: string; recurring?: { name?: string; auto?: boolean }; categoryId?: string; category?: string; concept?: string;
      period?: string; spentOn?: string | null; amountCents?: number; accountId?: string; paidFrom?: string; note?: string; vatCents?: number | null;
    }>();
    if (!isMonth(b.period)) return bad(c, "invalid_period");
    if (b.vatCents !== undefined && b.vatCents !== null && !isCents(b.vatCents)) return bad(c, "invalid_amount");
    if (b.spentOn && !isDate(b.spentOn)) return bad(c, "invalid_date");
    if (!isCents(b.amountCents, 1)) return bad(c, "invalid_amount");
    const db = c.env.DB;
    let recurring: { id: string; name: string; categoryId: string | null; category: string } | null = null;
    let newRecurring: string | null = null;
    if (b.recurringId) {
      recurring = await db.prepare(`SELECT r.id, r.name, r.category_id AS categoryId, ${FIXED_CATEGORY_SQL} AS category FROM recurring_expenses r WHERE r.id = ?`)
        .bind(b.recurringId).first();
      if (!recurring) return bad(c, "not_found", 404);
    } else if (b.recurring) {
      newRecurring = text(b.recurring.name, 60);
      if (!newRecurring) return bad(c, "invalid_name");
      if (await db.prepare("SELECT 1 FROM recurring_expenses WHERE name = ?").bind(newRecurring).first()) return bad(c, "recurring_exists", 409);
    }
    const fixed = !!(recurring || newRecurring);
    const concept = fixed ? optText(b.concept, 80) ?? recurring?.name ?? newRecurring : text(b.concept, 80);
    if (!concept) return bad(c, "invalid_concept");
    if (!b.accountId && !text(b.paidFrom, 40)) return bad(c, "invalid_paid_from");
    if (!fixed && !b.categoryId && !text(b.category, 40)) return bad(c, "invalid_category");
    // Everything else is valid: only now may a new category or account be added.
    const account = await catalogEntry(c, "money_accounts", b.accountId, b.paidFrom);
    if (!account) return bad(c, "invalid_paid_from");
    const picked = b.categoryId || b.category ? await catalogEntry(c, "expense_categories", b.categoryId, b.category) : null;
    if ((b.categoryId || b.category) && !picked) return bad(c, "invalid_category");
    const category = picked ?? (recurring ? { id: recurring.categoryId, name: recurring.category } : await db.prepare("SELECT id, name FROM expense_categories WHERE id = 'cat-fijos'").first<{ id: string; name: string }>());
    if (!category) return bad(c, "invalid_category");

    const id = crypto.randomUUID();
    const recurringId = recurring?.id ?? (newRecurring ? crypto.randomUUID() : null);
    const stmts = [];
    if (newRecurring) {
      // Its first payment is this one; "automatic" books the next months by itself.
      const thisMonth = localToday(c.env).slice(0, 7);
      stmts.push(db.prepare("INSERT INTO recurring_expenses (id, name, expected_cents, auto_from, category_id, account_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(recurringId, newRecurring, b.amountCents, b.recurring?.auto ? (b.period! > thisMonth ? b.period : thisMonth) : null, picked?.id ?? null, account.id, now()));
    }
    stmts.push(db.prepare(
      `INSERT INTO expenses (id, kind, recurring_id, category, category_id, concept, period, spent_on, amount_cents, paid_from, account_id, note, vat_cents, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, fixed ? "fixed" : "variable", recurringId, category.name, category.id, concept, b.period, b.spentOn || null, b.amountCents,
      account.name, account.id, optText(b.note, 200), b.vatCents ?? null, c.get("user").id, now()));
    await db.batch(stmts);
    return c.json({ id, recurringId });
  });

  // ---------- catalogs: expense categories and accounts ----------

  // Every entry with how much has gone through it (live rows, all months), so
  // spending can be read by category or by account.
  app.get("/admin/finance/catalogs", admin, async (c) => {
    const db = c.env.DB;
    const [categories, accounts] = await db.batch([
      db.prepare(
        `SELECT k.id, k.name, COUNT(e.id) AS uses, COALESCE(SUM(e.amount_cents), 0) AS cents
         FROM expense_categories k LEFT JOIN expenses e ON e.category_id = k.id AND e.voided_at IS NULL
         GROUP BY k.id ORDER BY k.name`,
      ),
      db.prepare(
        `SELECT a.id, a.name, COUNT(m.account_id) AS uses, COALESCE(SUM(m.cents), 0) AS cents
         FROM money_accounts a LEFT JOIN (
           SELECT account_id, amount_cents AS cents FROM expenses WHERE voided_at IS NULL
           UNION ALL SELECT account_id, amount_cents FROM teacher_payments WHERE voided_at IS NULL
         ) m ON m.account_id = a.id
         GROUP BY a.id ORDER BY a.name`,
      ),
    ]);
    return c.json({ categories: categories.results, accounts: studioFirst(accounts.results as { id: string; name: string }[]) });
  });

  for (const [path, table] of [["categories", "expense_categories"], ["accounts", "money_accounts"]] as const) {
    app.patch(`/admin/finance/${path}/:id`, admin, async (c) => {
      const db = c.env.DB, id = c.req.param("id");
      const name = text((await c.req.json<{ name?: string }>()).name, 40);
      if (!name) return bad(c, "invalid_name");
      const cur = await db.prepare(`SELECT name FROM ${table} WHERE id = ?`).bind(id).first<{ name: string }>();
      if (!cur) return bad(c, "catalog_not_found", 404);
      const conflict = await db.prepare(`SELECT entry_id FROM catalog_aliases WHERE catalog = ? AND name = ? AND entry_id != ?`).bind(table, name, id).first();
      if (conflict) return bad(c, "catalog_name_exists", 409);
      try {
        // Keep old names as aliases for installed clients and automatic entries.
        await db.batch([
          db.prepare(`INSERT OR IGNORE INTO catalog_aliases (catalog, name, entry_id) SELECT ?, name, id FROM ${table} WHERE id = ?`).bind(table, id),
          db.prepare(`UPDATE ${table} SET name = ? WHERE id = ?`).bind(name, id),
          ...(table === "expense_categories" ? [
            db.prepare("UPDATE expenses SET category = ? WHERE category_id = ?").bind(name, id),
          ] : [
            db.prepare("UPDATE expenses SET paid_from = ? WHERE account_id = ?").bind(name, id),
            db.prepare("UPDATE teacher_payments SET paid_from = ? WHERE account_id = ?").bind(name, id),
          ]),
        ]);
      } catch (e) {
        if (/UNIQUE/i.test(String(e))) return bad(c, "catalog_name_exists", 409);
        throw e;
      }
      return c.json({ id, name });
    });

    // Adding a name that exists (any case) returns that entry instead of a copy.
    app.post(`/admin/finance/${path}`, admin, async (c) => {
      const name = text((await c.req.json<{ name?: string }>()).name, 40);
      if (!name) return bad(c, "invalid_name");
      const existed = await c.env.DB.prepare(`SELECT 1 FROM ${table} WHERE name = ?1 UNION ALL SELECT 1 FROM catalog_aliases WHERE catalog = ?2 AND name = ?1`).bind(name, table).first();
      const entry = await catalogEntry(c, table, undefined, name);
      return entry ? c.json({ ...entry, created: !existed }) : bad(c, "invalid_name");
    });
  }

  app.post("/admin/finance/recurring", admin, async (c) => {
    const b = await c.req.json<{ name?: string; expectedCents?: number | null; auto?: boolean; categoryId?: string | null; accountId?: string | null; paidFrom?: string }>();
    const name = text(b.name, 60);
    if (!name) return bad(c, "invalid_name");
    if (b.expectedCents !== undefined && b.expectedCents !== null && !isCents(b.expectedCents, 1)) return bad(c, "invalid_amount");
    if (b.auto && !b.expectedCents) return bad(c, "auto_needs_amount");
    const category = b.categoryId ? await catalogEntry(c, "expense_categories", b.categoryId, null) : null;
    if (b.categoryId && !category) return bad(c, "invalid_category");
    const setsAccount = b.accountId !== undefined || b.paidFrom !== undefined;
    if (setsAccount && !b.accountId && !text(b.paidFrom, 40)) return bad(c, "invalid_paid_from");
    const account = setsAccount ? await catalogEntry(c, "money_accounts", b.accountId, b.paidFrom) : null;
    if (setsAccount && !account) return bad(c, "invalid_paid_from");
    const id = crypto.randomUUID();
    const res = await c.env.DB.prepare("INSERT INTO recurring_expenses (id, name, expected_cents, auto_from, category_id, account_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(id, name, b.expectedCents ?? null, b.auto ? localToday(c.env).slice(0, 7) : null, category?.id ?? null, account?.id ?? "acc-slou", now())
      .run();
    if (!res.meta.changes) return bad(c, "recurring_exists", 409);
    return c.json({ id });
  });

  app.patch("/admin/finance/recurring/:id", admin, async (c) => {
    const b = await c.req.json<{
      expectedCents?: number | null; active?: boolean; auto?: boolean; everyMonths?: number; dueDay?: number | null;
      categoryId?: string | null; category?: string; accountId?: string | null; paidFrom?: string;
    }>();
    const id = c.req.param("id");
    if (b.dueDay !== undefined && b.dueDay !== null && !(Number.isInteger(b.dueDay) && b.dueDay >= 1 && b.dueDay <= 31)) return bad(c, "invalid_due_day");
    if (b.expectedCents !== undefined && b.expectedCents !== null && !isCents(b.expectedCents, 1)) return bad(c, "invalid_amount");
    if (b.everyMonths !== undefined && !(Number.isInteger(b.everyMonths) && b.everyMonths >= 1 && b.everyMonths <= 12)) return bad(c, "invalid_every_months");
    const setsAccount = b.accountId !== undefined || b.paidFrom !== undefined;
    if (setsAccount && !b.accountId && !text(b.paidFrom, 40)) return bad(c, "invalid_paid_from");
    const existing = await c.env.DB.prepare("SELECT id FROM recurring_expenses WHERE id = ?").bind(id).first();
    if (!existing) return bad(c, "not_found", 404);
    if (b.dueDay !== undefined) await c.env.DB.prepare("UPDATE recurring_expenses SET due_day = ? WHERE id = ?").bind(b.dueDay, id).run();
    // The category of the months booked from now on; months already booked keep theirs.
    if (b.categoryId !== undefined || b.category !== undefined) {
      const category = b.categoryId || b.category ? await catalogEntry(c, "expense_categories", b.categoryId, b.category) : null;
      if ((b.categoryId || b.category) && !category) return bad(c, "invalid_category");
      await c.env.DB.prepare("UPDATE recurring_expenses SET category_id = ? WHERE id = ?").bind(category?.id ?? null, id).run();
    }
    // The default account for future automatic bookings and any unconfirmed automatic draft.
    if (setsAccount) {
      const account = await catalogEntry(c, "money_accounts", b.accountId, b.paidFrom);
      if (!account) return bad(c, "invalid_paid_from");
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE recurring_expenses SET account_id = ? WHERE id = ?").bind(account.id, id),
        c.env.DB.prepare(
          `UPDATE expenses SET paid_from = ?, account_id = ?
           WHERE recurring_id = ? AND voided_at IS NULL AND spent_on IS NULL AND note = '${AUTO_NOTE}'`,
        ).bind(account.name, account.id, id),
      ]);
    }
    if (b.everyMonths !== undefined) {
      // The cycle is anchored on the last month it was paid (or this month if never).
      await c.env.DB.prepare(
        `UPDATE recurring_expenses SET every_months = ?1,
           cycle_from = CASE WHEN ?1 = 1 THEN NULL ELSE COALESCE(
             (SELECT MAX(period) FROM expenses e WHERE e.recurring_id = recurring_expenses.id AND e.voided_at IS NULL), ?2) END
         WHERE id = ?3`,
      ).bind(b.everyMonths, localToday(c.env).slice(0, 7), id).run();
    }
    // A new amount applies from the next booking on; months already booked keep theirs.
    // Turning "automatic" on starts this month; off stops it (booked months stay).
    const res = await c.env.DB.prepare(
      `UPDATE recurring_expenses SET expected_cents = CASE WHEN ?1 THEN ?2 ELSE expected_cents END,
         active = COALESCE(?3, active),
         auto_from = CASE WHEN ?5 IS NULL THEN auto_from WHEN ?5 = 0 THEN NULL ELSE COALESCE(auto_from, ?6) END
       WHERE id = ?4`,
    )
      .bind(b.expectedCents !== undefined ? 1 : 0, b.expectedCents ?? null, b.active === undefined ? null : b.active ? 1 : 0, id,
        b.auto === undefined ? null : b.auto ? 1 : 0, localToday(c.env).slice(0, 7))
      .run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  // An automatic month is booked without a date; this records the day it was actually paid,
  // and optionally updates the account it was paid from, the real amount, or a note.
  app.post("/admin/finance/expenses/:id/paid", admin, async (c) => {
    const b = await c.req.json<{ date?: string; accountId?: string; paidFrom?: string; amountCents?: number; note?: string | null }>();
    const date = b.date ?? localToday(c.env);
    if (!isDate(date)) return bad(c, "invalid_date");
    if (b.amountCents !== undefined && !isCents(b.amountCents, 1)) return bad(c, "invalid_amount");
    const setsAccount = b.accountId !== undefined || b.paidFrom !== undefined;
    if (setsAccount && !b.accountId && !text(b.paidFrom, 40)) return bad(c, "invalid_paid_from");
    const id = c.req.param("id");
    const existing = await c.env.DB.prepare("SELECT id FROM expenses WHERE id = ? AND voided_at IS NULL").bind(id).first();
    if (!existing) return bad(c, "not_found", 404);
    const account = setsAccount ? await catalogEntry(c, "money_accounts", b.accountId, b.paidFrom) : null;
    if (setsAccount && !account) return bad(c, "invalid_paid_from");
    const hasNote = b.note !== undefined;
    const note = hasNote ? optText(b.note ?? "", 200) : null;
    const res = await c.env.DB.prepare(
      `UPDATE expenses SET spent_on = ?,
         paid_from = COALESCE(?, paid_from),
         account_id = COALESCE(?, account_id),
         amount_cents = COALESCE(?, amount_cents),
         note = CASE WHEN ? THEN ? ELSE note END
       WHERE id = ? AND voided_at IS NULL`,
    ).bind(date, account?.name ?? null, account?.id ?? null, b.amountCents ?? null, hasNote ? 1 : 0, note, id).run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  // The VAT on the expense's own invoice (creditable in Facturas); null = no invoice.
  app.post("/admin/finance/expenses/:id/vat", admin, async (c) => {
    const b = await c.req.json<{ vatCents?: number | null }>();
    if (b.vatCents !== null && !isCents(b.vatCents)) return bad(c, "invalid_amount");
    const res = await c.env.DB.prepare("UPDATE expenses SET vat_cents = ? WHERE id = ? AND voided_at IS NULL").bind(b.vatCents, c.req.param("id")).run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  // Voiding works the same for every money table: the row stays, marked,
  // so "Deshacer" can bring it back.
  const VOIDABLE: Record<string, string> = { payments: "teacher_payments", income: "income_entries", expenses: "expenses", extras: "teacher_extras" };
  app.post("/admin/finance/:table/:id/restore", admin, async (c) => {
    const table = VOIDABLE[c.req.param("table")];
    if (!table) return bad(c, "not_found", 404);
    const res = await c.env.DB.prepare(`UPDATE ${table} SET voided_at = NULL WHERE id = ? AND voided_at IS NOT NULL`).bind(c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });
  app.post("/admin/finance/:table/:id/void", admin, async (c) => {
    const table = VOIDABLE[c.req.param("table")];
    if (!table) return bad(c, "not_found", 404);
    const res = await c.env.DB.prepare(`UPDATE ${table} SET voided_at = ? WHERE id = ? AND voided_at IS NULL`).bind(now(), c.req.param("id")).run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  // ---------- one line of the month, record by record ----------
  // The summary's lines are sums; a click shows the records behind one line, each
  // with what can be corrected. kind: platform | other (key = source name), sale
  // (key = product category), payroll (key = "teacher|weekStart"), fixed (key =
  // concept) or general (key = expense id).
  type DetailRecord = { id: string; table: "income" | "expenses" | "payments" | null; date: string | null; label: string; note: string | null; cents: number; editable: boolean; concept?: string; category?: string; paidFrom?: string };
  app.get("/admin/finance/detail", admin, async (c) => {
    const month = monthOf(c);
    const kind = c.req.query("kind") ?? "", key = c.req.query("key") ?? "";
    const db = c.env.DB;
    let records: DetailRecord[] = [];
    let link: { href: string; label: string } | null = null;
    let accounts: string[] | undefined;
    if (kind === "platform" || kind === "other") {
      const rows = await db.prepare(
        `SELECT e.id, e.received_on AS date, e.amount_cents AS cents, e.visits, e.note FROM income_entries e JOIN income_sources s ON s.id = e.source_id
         WHERE s.name = ? AND e.period = ? AND e.voided_at IS NULL ORDER BY COALESCE(e.received_on, e.created_at)`,
      ).bind(key, month).all<{ id: string; date: string | null; cents: number; visits: number | null; note: string | null }>();
      records = rows.results.map((r) => ({ id: r.id, table: "income", date: r.date, label: r.visits ? `Ingreso · ${r.visits} visitas` : "Ingreso registrado", note: r.note, cents: r.cents, editable: true }));
      link = kind === "platform" ? { href: `/admin/finanzas/plataformas?mes=${month}`, label: "Ver en Plataformas" } : { href: `/admin/finanzas/ingresos?mes=${month}`, label: "Ver en Ingresos" };
    } else if (kind === "sale") {
      const rows = await db.prepare(
        `SELECT s.id, date(s.created_at, '${tz(c.env)}') AS date, SUM(i.qty * i.unit_price_cents) AS cents, GROUP_CONCAT(i.qty || ' × ' || i.name, ', ') AS label
         FROM sale_items i JOIN sales s ON s.id = i.sale_id
         WHERE s.voided_at IS NULL AND i.category = ? AND strftime('%Y-%m', s.created_at, '${tz(c.env)}') = ? GROUP BY s.id ORDER BY s.created_at`,
      ).bind(key, month).all<{ id: string; date: string; cents: number; label: string }>();
      records = rows.results.map((r) => ({ id: r.id, table: null, date: r.date, label: r.label, note: null, cents: r.cents, editable: false }));
      link = { href: "/staff/hoy", label: "Ir a Ventas del día" };
    } else if (kind === "payroll") {
      const [name, weekStart] = key.split("|");
      const rows = await db.prepare(
        `SELECT p.id, p.paid_on AS date, p.week_start AS weekStart, p.amount_cents AS cents, p.paid_from AS paidFrom, p.note FROM teacher_payments p JOIN teachers t ON t.id = p.teacher_id
         WHERE t.name = ? AND p.voided_at IS NULL AND substr(p.paid_on, 1, 7) = ? ORDER BY p.paid_on`,
      ).bind(name, month).all<{ id: string; date: string; weekStart: string | null; cents: number; paidFrom: string; note: string | null }>();
      records = rows.results.filter((r) => !weekStart || weekOf(r.weekStart ?? r.date)[0] === weekStart)
        .map((r) => ({ id: r.id, table: "payments", date: r.date, label: `Pago · ${r.paidFrom}`, note: r.note, cents: r.cents, editable: true }));
      link = { href: `/admin/finanzas/maestras?mes=${month}`, label: "Ir a Nómina del mes" };
    } else if (kind === "fixed" || kind === "general") {
      const [rows, accountRows] = await db.batch([
        db.prepare(
          `SELECT id, spent_on AS date, concept, category, amount_cents AS cents, paid_from AS paidFrom, note FROM expenses
           WHERE voided_at IS NULL AND period = ? AND ${kind === "fixed" ? "kind = 'fixed' AND concept = ?" : "id = ?"} ORDER BY COALESCE(spent_on, created_at)`,
        ).bind(month, key),
        db.prepare("SELECT id, name FROM money_accounts ORDER BY name"),
      ]);
      records = (rows.results as { id: string; date: string | null; concept: string; category: string; cents: number; paidFrom: string; note: string | null }[]).map((r) => ({
        id: r.id, table: "expenses", date: r.date, label: `${r.concept} · ${r.category} · ${r.paidFrom}`, note: r.note, cents: r.cents, editable: true,
        concept: r.concept, category: r.category, paidFrom: r.paidFrom,
      }));
      accounts = studioFirst(accountRows.results as { id: string; name: string }[]).map((a) => a.name);
      link = { href: `/admin/finanzas/gastos?mes=${month}`, label: "Ir a Gastos" };
    } else return bad(c, "invalid_kind");
    return c.json({ records, totalCents: records.reduce((n, r) => n + r.cents, 0), link, ...(accounts ? { accounts } : {}) });
  });

  // A correction never rewrites history: the record is voided and a corrected copy
  // takes its place, in one batch, with a note pointing at the original.
  const CORRECTABLE: Record<string, { table: string; date: string }> = {
    income: { table: "income_entries", date: "received_on" }, expenses: { table: "expenses", date: "spent_on" }, payments: { table: "teacher_payments", date: "paid_on" },
  };
  app.post("/admin/finance/correct", admin, async (c) => {
    const b = await c.req.json<{
      table?: string; id?: string; amountCents?: number; date?: string | null; concept?: string; note?: string | null;
      method?: string; paidFrom?: string; accountId?: string; category?: string; categoryId?: string; vatCents?: number | null; teacherId?: string;
    }>();
    const spec = CORRECTABLE[b.table ?? ""];
    if (!spec || !b.id) return bad(c, "not_found", 404);
    if (!isCents(b.amountCents, b.table === "income" ? 0 : 1)) return bad(c, "invalid_amount");
    if (b.date && !isDate(b.date)) return bad(c, "invalid_date");
    if (b.table === "payments" && (!b.date || b.date > localToday(c.env))) return bad(c, "invalid_date");
    if (b.table === "expenses" && b.vatCents !== undefined && b.vatCents !== null && !isCents(b.vatCents)) return bad(c, "invalid_amount");
    const method = b.table === "payments" && b.method !== undefined ? METHODS.find((m) => m === b.method) : null;
    if (method === undefined) return bad(c, "invalid_method");
    const changesAccount = (b.table === "payments" || b.table === "expenses") && (b.paidFrom !== undefined || b.accountId !== undefined);
    const paidFromText = changesAccount ? text(b.paidFrom, 40) : null;
    if (changesAccount && !b.accountId && !paidFromText) return bad(c, "invalid_paid_from");
    const changesCategory = b.table === "expenses" && (b.category !== undefined || b.categoryId !== undefined);
    const categoryText = changesCategory ? text(b.category, 40) : null;
    if (changesCategory && !b.categoryId && !categoryText) return bad(c, "invalid_category");
    const concept = b.table === "expenses" && b.concept !== undefined ? optText(b.concept, 80) : null;
    if (b.table === "expenses" && b.concept !== undefined && !concept) return bad(c, "invalid_concept");
    const row = await c.env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ? AND voided_at IS NULL`).bind(b.id).first<Record<string, unknown>>();
    if (!row) return bad(c, "not_found", 404);
    const teacherId = b.table === "payments" ? b.teacherId : undefined;
    if (teacherId !== undefined && !(typeof teacherId === "string" && await c.env.DB.prepare("SELECT 1 FROM teachers WHERE id = ?").bind(teacherId).first())) return bad(c, "teacher_not_found", 404);
    const expenseAccount = b.table === "expenses" && changesAccount ? await catalogEntry(c, "money_accounts", b.accountId, b.paidFrom) : null;
    if (b.table === "expenses" && changesAccount && !expenseAccount) return bad(c, "invalid_paid_from");
    const expenseCategory = changesCategory ? await catalogEntry(c, "expense_categories", b.categoryId, b.category) : null;
    if (changesCategory && !expenseCategory) return bad(c, "invalid_category");
    const id = crypto.randomUUID();
    const copy: Record<string, unknown> = { ...row, id, amount_cents: b.amountCents, created_by: c.get("user").id, created_at: now(), voided_at: null };
    if (b.date !== undefined) copy[spec.date] = b.date || null;
    if (concept) copy.concept = concept;
    if (method) copy.method = method;
    if (teacherId !== undefined) copy.teacher_id = teacherId;
    if (b.table === "payments" && paidFromText && paidFromText !== row.paid_from) {
      copy.paid_from = paidFromText;
      copy.account_id = null; // Let the payment insert trigger resolve the account name.
    }
    if (expenseAccount) {
      copy.paid_from = expenseAccount.name;
      copy.account_id = expenseAccount.id;
    }
    if (expenseCategory) {
      copy.category = expenseCategory.name;
      copy.category_id = expenseCategory.id;
    }
    if (b.table === "expenses" && b.vatCents !== undefined) copy.vat_cents = b.vatCents;
    const original = optText(b.note ?? (row.note as string | null) ?? "", 160);
    copy.note = `${original ? `${original} · ` : ""}Corrige ${String(row.id).slice(0, 8)}`;
    const cols = Object.keys(copy);
    const corrections = [
      c.env.DB.prepare(`UPDATE ${spec.table} SET voided_at = ? WHERE id = ? AND voided_at IS NULL`).bind(now(), b.id),
      c.env.DB.prepare(`INSERT INTO ${spec.table} (${cols.join(", ")}) SELECT ${cols.map(() => "?").join(", ")} WHERE changes() = 1`).bind(...cols.map((k) => copy[k] ?? null)),
    ];
    if (b.table === "income") corrections.push(c.env.DB.prepare(
      `UPDATE invoices SET income_entry_id = ?, received_cents = ?,
       withholdings_confirmed = CASE WHEN ? <> ? OR (? IS NOT NULL AND ? <> paid_on) THEN 0 ELSE withholdings_confirmed END,
       paid_on = COALESCE(?, paid_on) WHERE income_entry_id = ? AND voided_at IS NULL AND changes() = 1`,
    ).bind(id, b.amountCents, b.amountCents, row.amount_cents, b.date ?? null, b.date ?? null, b.date ?? null, b.id));
    const [voided] = await c.env.DB.batch(corrections);
    return voided.meta.changes ? c.json({ id }) : bad(c, "not_found", 404);
  });

  // ---------- income statement ----------

  app.get("/admin/finance/summary", admin, async (c) => {
    const month = monthOf(c);
    await autoExpenses(c);
    const first = shiftMonth(month, -11);
    const off = tz(c.env);
    const db = c.env.DB;
    const saleMonth = `strftime('%Y-%m', s.created_at, '${off}')`;
    const [platforms, counter, teacherPay, earned, expenses, fromAccounts, trendIn, trendSales, trendOut, owed, saved, groups, clients] = await db.batch([
      db.prepare(
        `SELECT s.name, s.kind, COALESCE(SUM(e.amount_cents), 0) AS cents, SUM(e.visits) AS visits
         FROM income_entries e JOIN income_sources s ON s.id = e.source_id
         WHERE e.voided_at IS NULL AND e.period = ? GROUP BY s.id ORDER BY cents DESC`,
      ).bind(month),
      db.prepare(
        `SELECT i.category, COALESCE(SUM(i.qty * i.unit_price_cents), 0) AS cents, SUM(i.qty) AS units
         FROM sale_items i JOIN sales s ON s.id = i.sale_id
         WHERE s.voided_at IS NULL AND ${saleMonth} = ? GROUP BY i.category`,
      ).bind(month),
      db.prepare(
        `SELECT t.name, SUM(p.amount_cents) AS cents FROM teacher_payments p JOIN teachers t ON t.id = p.teacher_id
         WHERE p.voided_at IS NULL AND substr(p.paid_on, 1, 7) = ? GROUP BY t.id ORDER BY cents DESC`,
      ).bind(month),
      db.prepare(
        `SELECT t.name, SUM(k.classes) AS classes, SUM(k.people) AS people, SUM(k.cents) AS cents FROM (
           SELECT teacher_id, 1 - cancelled AS classes, COALESCE(people, 0) AS people, pay_cents AS cents
             FROM teacher_classes WHERE voided_at IS NULL AND substr(class_date, 1, 7) = ?1
           UNION ALL SELECT teacher_id, 0, 0, amount_cents FROM teacher_extras WHERE voided_at IS NULL AND substr(extra_date, 1, 7) = ?1
         ) k JOIN teachers t ON t.id = k.teacher_id GROUP BY t.id ORDER BY cents DESC`,
      ).bind(month),
      db.prepare(
        `SELECT kind, category, concept, SUM(amount_cents) AS cents FROM expenses
         WHERE voided_at IS NULL AND period = ? GROUP BY kind, CASE WHEN kind = 'fixed' THEN concept ELSE category END ORDER BY kind, cents DESC`,
      ).bind(month),
      db.prepare(
        `SELECT paid_from AS account, SUM(cents) AS cents FROM (
           SELECT paid_from, amount_cents AS cents FROM teacher_payments WHERE voided_at IS NULL AND substr(paid_on, 1, 7) = ?1
           UNION ALL SELECT paid_from, amount_cents FROM expenses WHERE voided_at IS NULL AND period = ?1
         ) GROUP BY paid_from ORDER BY cents DESC`,
      ).bind(month),
      db.prepare(
        `SELECT e.period AS month, SUM(CASE WHEN s.kind = 'platform' THEN e.amount_cents ELSE 0 END) AS platforms,
                SUM(CASE WHEN s.kind = 'other' THEN e.amount_cents ELSE 0 END) AS other
         FROM income_entries e JOIN income_sources s ON s.id = e.source_id
         WHERE e.voided_at IS NULL AND e.period BETWEEN ? AND ? GROUP BY e.period`,
      ).bind(first, month),
      db.prepare(
        `SELECT ${saleMonth} AS month, SUM(s.total_cents) AS sales FROM sales s
         WHERE s.voided_at IS NULL AND ${saleMonth} BETWEEN ? AND ? GROUP BY month`,
      ).bind(first, month),
      db.prepare(
        `SELECT month, SUM(teachers) AS teachers, SUM(fixed) AS fixed, SUM(variable) AS variable FROM (
           SELECT substr(paid_on, 1, 7) AS month, amount_cents AS teachers, 0 AS fixed, 0 AS variable FROM teacher_payments WHERE voided_at IS NULL
           UNION ALL SELECT period, 0, CASE WHEN kind = 'fixed' THEN amount_cents ELSE 0 END, CASE WHEN kind = 'variable' THEN amount_cents ELSE 0 END
             FROM expenses WHERE voided_at IS NULL
         ) WHERE month BETWEEN ? AND ? GROUP BY month`,
      ).bind(first, month),
      db.prepare(`SELECT COALESCE(SUM(MAX(0, owed)), 0) AS cents FROM (SELECT ${OWED_SQL} AS owed FROM teachers t WHERE t.active = 1)`),
      db.prepare(
        `SELECT t.name, SUM(1 - k.cancelled) AS classes, SUM(${STANDARD_PAY_SQL("k")}) AS cents
         FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
         WHERE k.voided_at IS NULL AND substr(k.class_date, 1, 7) = ? AND ${UNPAID} GROUP BY t.id HAVING cents > 0 ORDER BY cents DESC`,
      ).bind(month),
      // Studio classes vs each client's: the students never mix, so cost per student is split.
      db.prepare(
        `SELECT COALESCE(src.name, (SELECT value FROM studio_settings WHERE key = 'studio_class_group_name')) AS grp, SUM(1 - k.cancelled) AS classes, SUM(COALESCE(k.people, 0)) AS people, SUM(k.pay_cents) AS cents
         FROM teacher_classes k LEFT JOIN income_sources src ON src.id = k.source_id
         WHERE k.voided_at IS NULL AND substr(k.class_date, 1, 7) = ? GROUP BY k.source_id ORDER BY k.source_id IS NOT NULL, grp`,
      ).bind(month),
      // Each per-class client's deal: what it owes for the classes given, what was recorded, what the classes cost.
      db.prepare(
        `SELECT s.id, s.name, COALESCE(${classGroupRateSQL("?2")}, 0) AS rateCents,
                COALESCE(SUM(CASE WHEN k.cancelled = 0 THEN COALESCE(${CLASS_GROUP_RATE_SQL}, 0) ELSE 0 END), 0) AS expectedCents,
                COALESCE(SUM(CASE WHEN k.cancelled = 0 THEN 1 ELSE 0 END), 0) AS classes,
                COALESCE(SUM(k.people), 0) AS people, COALESCE(SUM(k.pay_cents), 0) AS teacherCents,
                (SELECT COALESCE(SUM(amount_cents), 0) FROM income_entries e WHERE e.source_id = s.id AND e.voided_at IS NULL AND e.period = ?1) AS receivedCents
         FROM income_sources s
         LEFT JOIN teacher_classes k ON k.source_id = s.id AND k.voided_at IS NULL AND substr(k.class_date, 1, 7) = ?1
         WHERE s.class_rate_cents IS NOT NULL GROUP BY s.id`,
      ).bind(month, localToday(c.env)),
    ]);

    const otherRows = (platforms.results as { kind: string }[]).filter((r) => r.kind === "other");
    const fixedRows = (expenses.results as { kind: string }[]).filter((r) => r.kind === "fixed");
    const variableRows = (expenses.results as { kind: string }[]).filter((r) => r.kind === "variable");
    // The totals are the shared definition (monthTotals); the rows above only break them down.
    const totals = await monthTotals(db, month, off);
    const { counterSales: _sales, total: totalIn, ...income } = totals.income;
    const byPlatform = await platformIncome(db, first, month);
    const { total: totalOut, ...spend } = totals.expenses;

    // The month as the reception spreadsheet reads it ("Pagos maestras"): platforms in
    // its order with gross and net, general sales, payroll by week with each teacher,
    // fixed and general expenses, and the balance. Totals are monthTotals' (net); the
    // gross column only adds back what the platforms withhold.
    const [payRows, generalRows, bookingRows] = await db.batch([
      db.prepare(
        `SELECT t.name, p.paid_on AS paidOn, p.week_start AS weekStart, p.amount_cents AS cents, p.paid_from AS paidFrom
         FROM teacher_payments p JOIN teachers t ON t.id = p.teacher_id
         WHERE p.voided_at IS NULL AND substr(p.paid_on, 1, 7) = ? ORDER BY p.paid_on, t.name`,
      ).bind(month),
      db.prepare(
        `SELECT id, concept, category, spent_on AS spentOn, amount_cents AS cents, paid_from AS paidFrom FROM expenses
         WHERE voided_at IS NULL AND kind = 'variable' AND period = ? ORDER BY COALESCE(spent_on, period), created_at`,
      ).bind(month),
      // Bookings of the month (Fitune import and the app) by where they come from:
      // a platform, or direct — the SLOU package it was paid with (Fitune's payment
      // option) or a booking made in the app. Counts only, never money.
      db.prepare(
        `SELECT CASE WHEN platform = 'courtesy' THEN 'courtesy' WHEN platform IS NOT NULL THEN 'platform' ELSE 'direct' END AS kind,
                CASE WHEN platform IS NOT NULL THEN platform WHEN payment IS NOT NULL AND TRIM(payment) <> '' THEN TRIM(payment)
                     WHEN source = 'slou' THEN 'app' ELSE '' END AS label,
                SUM(status = 'booked') AS booked, SUM(status = 'attended') AS attended, SUM(status = 'no_show') AS noShows
         FROM client_visits WHERE substr(class_date, 1, 7) = ? AND status IN ('booked', 'attended', 'no_show')
         GROUP BY kind, label ORDER BY kind, attended DESC`,
      ).bind(month),
    ]);
    const VISIT_LABEL: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", classpass: "ClassPass", courtesy: "Cortesía", app: "Reserva en la app de SLOU", "": "Fitune, sin paquete registrado" };
    const bookings = (bookingRows.results as { kind: "platform" | "direct" | "courtesy"; label: string; booked: number; attended: number; noShows: number }[])
      .map((r) => ({ ...r, label: r.kind === "direct" && r.label !== "app" && r.label !== "" ? r.label : VISIT_LABEL[r.label] ?? r.label }));
    const SHEET_ORDER = ["fitpass", "totalpass", "wellhub", "fitune", "koltin"];
    const rank = (name: string) => { const i = SHEET_ORDER.indexOf(name.toLowerCase().replace(/\s+/g, "")); return i < 0 ? SHEET_ORDER.length : i; };
    const sheetPlatforms = totals.platforms
      .map((r) => ({
        name: r.name, basis: r.basis, visits: r.visits, classes: r.classes, visitRateCents: r.visitRateCents,
        estimated: r.basis !== "collected" && r.estimateCents > 0,
        // Fitune's card sales: their net is minus the terminal's and Stripe's fees.
        feeCents: r.sourceId === FITUNE_SOURCE ? totals.fees.fitune.feeCents : 0,
        grossCents: r.collectedGrossCents + r.estimateGrossCents,
        netCents: r.collectedCents + r.estimateCents - (r.sourceId === FITUNE_SOURCE ? totals.fees.fitune.feeCents : 0),
      }))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    const sum = (rows: { cents?: number; netCents?: number; grossCents?: number }[], f: "cents" | "netCents" | "grossCents") => rows.reduce((n, r) => n + (r[f] ?? 0), 0);
    const sheetSales = [
      // Nueva venta's card sales carry the terminal's fee in their net.
      ...(counter.results as { category: string; cents: number; units: number }[]).map((r) => {
        const feeCents = totals.fees.counter.byCategory[r.category] ?? 0;
        return { label: r.category, kind: "counter" as const, units: r.units, cents: r.cents, feeCents, netCents: r.cents - feeCents };
      }),
      ...(otherRows as unknown as { name: string; cents: number }[]).map((r) => ({ label: r.name, kind: "other" as const, units: null, cents: r.cents, feeCents: 0, netCents: r.cents })),
    ];
    const platformsNet = sum(sheetPlatforms, "netCents"), platformsGross = sum(sheetPlatforms, "grossCents"), salesCents = sum(sheetSales, "cents"), salesNetCents = sum(sheetSales, "netCents");
    // Anything monthTotals counts that the lines above do not show (an inactive platform, an invoice of another customer).
    const otherIncomeCents = totalIn - platformsNet - salesNetCents;
    const weeks = new Map<string, { weekStart: string; weekEnd: string; cents: number; teachers: { name: string; cents: number; paidFrom: string }[] }>();
    for (const p of payRows.results as { name: string; paidOn: string; weekStart: string | null; cents: number; paidFrom: string }[]) {
      const [start, end] = weekOf(p.weekStart ?? p.paidOn);
      const w = weeks.get(start) ?? { weekStart: start, weekEnd: end, cents: 0, teachers: [] };
      const t = w.teachers.find((x) => x.name === p.name);
      if (t) t.cents += p.cents; else w.teachers.push({ name: p.name, cents: p.cents, paidFrom: p.paidFrom });
      w.cents += p.cents;
      weeks.set(start, w);
    }
    const incomeGross = platformsGross + salesCents + otherIncomeCents;
    const sheet = {
      platforms: sheetPlatforms, platformsGross, platformsNet,
      sales: sheetSales, salesCents, salesNetCents, otherIncomeCents,
      // Card fees netted in the lines above, and any rate still unknown.
      fees: totals.fees,
      incomeGross, incomeNet: totalIn,
      payroll: [...weeks.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)), payrollCents: spend.teachers,
      fixed: (fixedRows as unknown as { concept: string; cents: number }[]).map((r) => ({ concept: r.concept, cents: r.cents })), fixedCents: spend.fixed,
      general: generalRows.results, generalCents: spend.variable,
      expensesCents: totalOut,
      balanceGross: incomeGross - totalOut, balanceNet: totals.result,
      bookings,
    };

    const byMonth = (rows: unknown[]) => new Map((rows as { month: string }[]).map((r) => [r.month, r as unknown as Record<string, number>]));
    const ins = byMonth(trendIn.results), sales = byMonth(trendSales.results), outs = byMonth(trendOut.results);
    const fees = await paymentFees(db, first, month, off);
    const trend = Array.from({ length: 12 }, (_, i) => {
      const m = shiftMonth(first, i);
      const a = ins.get(m), s = sales.get(m), o = outs.get(m);
      const { invoices, estimated } = monthExtras(byPlatform, m);
      const feeCents = fees.get(m)?.feeCents ?? 0;
      const inc = (a?.platforms ?? 0) + (a?.other ?? 0) + (s?.sales ?? 0) + invoices + estimated - feeCents;
      const out = (o?.teachers ?? 0) + (o?.fixed ?? 0) + (o?.variable ?? 0);
      return { month: m, platforms: a?.platforms ?? 0, other: a?.other ?? 0, counter: s?.sales ?? 0, invoices, estimated, feeCents, teachers: o?.teachers ?? 0, fixed: o?.fixed ?? 0, variable: o?.variable ?? 0, income: inc, expenses: out, result: inc - out };
    });

    return c.json({
      month,
      income: { ...income, total: totalIn, platforms_detail: platforms.results.filter((r) => (r as { kind: string }).kind === "platform"), other_detail: otherRows, counter_detail: counter.results,
        // Platforms with nothing collected for the month: their estimate, and what it comes from.
        estimated_detail: totals.platforms.filter((r) => r.estimateCents > 0).map((r) => ({ name: r.name, cents: r.estimateCents, basis: r.basis, visits: r.visits, classes: r.classes })) },
      expenses: { ...spend, total: totalOut, teachers_detail: teacherPay.results, fixed_detail: fixedRows, variable_detail: variableRows },
      result: totals.result,
      sheet,
      margin: totalIn ? Math.round((totals.result / totalIn) * 100) : null,
      earnedByTeacher: earned.results,
      // Classes partners taught for free, valued at the standard rate: money the studio did not spend.
      partnerSavings: saved.results,
      groups: groups.results,
      clients: (clients.results as { rateCents: number; expectedCents: number; classes: number; teacherCents: number; receivedCents: number }[]).map((r) => ({
        ...r,
        expectedCents: r.expectedCents,
        // Margin on what was actually recorded; falls back to what the classes are worth if not billed yet.
        marginCents: (r.receivedCents || r.expectedCents) - r.teacherCents,
      })),
      teachersOwedCents: (owed.results[0] as { cents: number }).cents,
      paidFrom: fromAccounts.results,
      trend,
      payments: await monthPayments(db, month, localToday(c.env), totals.platforms),
    });
  });
}

// Accounts money leaves from: the studio's first, then the rest of the catalog.
function accountsQuery(c: Ctx) {
  return c.env.DB.prepare("SELECT name FROM money_accounts ORDER BY id != 'acc-slou', name");
}
const accountNames = (rows: unknown[]) => (rows as { name: string }[]).map((r) => r.name);
const studioFirst = <T extends { id: string; name: string }>(rows: T[]) => [...rows].sort((a, b) => Number(b.id === "acc-slou") - Number(a.id === "acc-slou") || a.name.localeCompare(b.name));

// ---------- classes, shared by admin (with pay) and reception (without) ----------

type ClassInput = { teacherId?: string; date?: string; time?: string | null; people?: number | null; note?: string; scheduleId?: string | null; planId?: string | null; cancelled?: boolean; sourceId?: string | null; payCents?: number | null };

// A client that pays per class (Koltin). undefined/null = the studio's own class; false = unknown id.
async function classClient(c: Ctx, sourceId: unknown): Promise<string | null | false> {
  if (sourceId === undefined || sourceId === null || sourceId === "") return null;
  if (typeof sourceId !== "string") return false;
  const row = await c.env.DB.prepare("SELECT id FROM income_sources WHERE id = ? AND class_rate_cents IS NOT NULL AND active = 1").bind(sourceId).first<{ id: string }>();
  return row ? row.id : false;
}
type ClassResult = { id: string; payCents: number } | { error: string; status: 400 | 404 | 409 };

export async function recordClass(c: Ctx, b: ClassInput): Promise<ClassResult> {
  const db = c.env.DB;
  const cancelled = b.cancelled === true;
  const teacher = b.teacherId ? await db.prepare("SELECT * FROM teachers WHERE id = ?").bind(b.teacherId).first<TeacherRow>() : null;
  if (!teacher || (!teacher.active && !cancelled)) return { error: "teacher_not_found", status: 404 };
  if (!isDate(b.date)) return { error: "invalid_date", status: 400 };
  if (b.date > localToday(c.env)) return { error: "future_class", status: 400 };
  let time = b.time == null || b.time === "" ? null : normalizeTime(b.time);
  if (b.time != null && b.time !== "" && !time) return { error: "invalid_time", status: 400 };
  // The group comes from the timetable slot; an extra class may name it directly.
  let client = await classClient(c, b.sourceId);
  if (client === false) return { error: "source_not_found", status: 404 };
  let assignedTeacherId: string | null = null;
  if (b.scheduleId) {
    const slot = await db.prepare(`SELECT s.class_time, s.source_id,
      CASE WHEN s.active = 1 AND s.weekday = CAST(strftime('%w', ?1, '-1 day') AS INTEGER) + 1
        AND (s.starts_on IS NULL OR s.starts_on <= ?1) AND (s.ends_on IS NULL OR s.ends_on >= ?1)
        THEN COALESCE(o.teacher_id, s.teacher_id) END AS teacherId
      FROM class_schedule s LEFT JOIN class_day_plan o ON o.schedule_id = s.id AND o.class_date = ?1 AND o.kind = 'override' AND o.voided_at IS NULL
      WHERE s.id = ?2`).bind(b.date, b.scheduleId).first<{ class_time: string; source_id: string | null; teacherId: string | null }>();
    if (!slot) return { error: "slot_not_found", status: 404 };
    time = time ?? slot.class_time;
    client = slot.source_id;
    assignedTeacherId = time === slot.class_time ? slot.teacherId : null;
  }
  // An extra class planned for that day: its time and group come from the plan.
  if (b.planId) {
    const plan = await db.prepare("SELECT class_date, class_time, source_id, teacher_id AS teacherId FROM class_day_plan WHERE id = ? AND kind = 'extra' AND voided_at IS NULL")
      .bind(b.planId).first<{ class_date: string; class_time: string | null; source_id: string | null; teacherId: string }>();
    if (!plan || plan.class_date !== b.date) return { error: "slot_not_found", status: 404 };
    time = plan.class_time;
    client = plan.source_id;
    assignedTeacherId = plan.teacherId;
  }
  // A cancellation can close an uncovered slot without attributing pay to anyone.
  if (!teacher.active && assignedTeacherId !== teacher.id) return { error: "teacher_not_found", status: 404 };
  const people = cancelled || b.people === undefined || b.people === null ? null : b.people;
  if (people !== null && (!Number.isInteger(people) || people < 0 || people > STUDIO_BEDS)) return { error: "invalid_people", status: 400 };

  // A specific amount agreed for this class wins over the tiers or the rate.
  const custom = !cancelled && b.payCents != null;
  if (custom && !isCents(b.payCents)) return { error: "invalid_amount", status: 400 };
  let pay = 0;
  if (cancelled) {
    pay = 0; // cancelled ahead of time: nobody is paid
  } else if (custom) {
    pay = b.payCents!;
  } else if (teacher.pay_scheme === "per_class_tiered") {
    if (people === null) return { error: "people_required", status: 400 };
    pay = await attendancePay(db, teacher.id, b.date, people);
  } else if (teacher.pay_scheme === "per_class_flat") {
    pay = teacher.rate_cents ?? 0;
  } else {
    // Weekly pay rides on the first class of the week; the others record 0.
    const [mon, sun] = weekOf(b.date);
    const already = await db.prepare(
      "SELECT 1 FROM teacher_classes WHERE teacher_id = ? AND voided_at IS NULL AND class_date BETWEEN ? AND ? AND pay_cents > 0 LIMIT 1",
    ).bind(teacher.id, mon, sun).first();
    pay = weeklyClassPay(teacher.rate_cents, !!already);
  }
  const id = crypto.randomUUID();
  try {
    await db.prepare(
      `INSERT INTO teacher_classes (id, teacher_id, class_date, class_time, people, pay_cents, pay_custom, note, schedule_id, day_plan_id, cancelled, source_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, teacher.id, b.date, time, people, pay, custom ? 1 : 0, optText(b.note, 200), b.scheduleId ?? null, b.planId ?? null, cancelled ? 1 : 0, client, c.get("user").id, now()).run();
  } catch (e) {
    // The slot already has a live record for that day (double tap, two iPads).
    if (/UNIQUE/i.test(String(e))) return { error: "class_already_recorded", status: 409 };
    throw e;
  }
  // Who was booked and did not check in missed it; a cancelled class gives the class back.
  await settleClass(c, b.date, time, cancelled);
  return { id, payCents: pay };
}

// Reception may only undo what it recorded in the last 12 hours; admins anything.
const RECENT_HOURS = 12;
const editableBy = (isAdmin: boolean, col = "created_at") => (isAdmin ? "1" : `${col} > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${RECENT_HOURS} hours')`);

export async function voidClass(c: Ctx, id: string, isAdmin: boolean) {
  const db = c.env.DB;
  const k = await db.prepare(
    `SELECT k.id, k.teacher_id, k.class_date, k.pay_cents, t.pay_scheme FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
     WHERE k.id = ? AND k.voided_at IS NULL AND ${editableBy(isAdmin, "k.created_at")}`,
  ).bind(id).first<{ id: string; teacher_id: string; class_date: string; pay_cents: number; pay_scheme: string }>();
  if (!k) return false;
  const stmts = [db.prepare("UPDATE teacher_classes SET voided_at = ? WHERE id = ?").bind(now(), k.id)];
  // A weekly teacher keeps her week if she taught another class in it: the pay moves there.
  if (k.pay_scheme === "weekly_fixed" && k.pay_cents > 0) {
    const [mon, sun] = weekOf(k.class_date);
    stmts.push(
      db.prepare(
        `UPDATE teacher_classes SET pay_cents = ? WHERE id = (
           SELECT id FROM teacher_classes WHERE teacher_id = ? AND voided_at IS NULL AND id <> ? AND class_date BETWEEN ? AND ?
           ORDER BY class_date, created_at LIMIT 1)`,
      ).bind(k.pay_cents, k.teacher_id, k.id, mon, sun),
      // The voided row gives its pay away, so restoring it later cannot pay the week twice.
      db.prepare("UPDATE teacher_classes SET pay_cents = 0 WHERE id = ? AND EXISTS (SELECT 1 FROM teacher_classes WHERE teacher_id = ? AND voided_at IS NULL AND class_date BETWEEN ? AND ? AND pay_cents > 0)")
        .bind(k.id, k.teacher_id, mon, sun),
    );
  }
  await db.batch(stmts);
  return true;
}

export async function restoreClass(c: Ctx, id: string, isAdmin: boolean) {
  const db = c.env.DB;
  const k = await db.prepare("SELECT teacher_id, class_date FROM teacher_classes WHERE id = ?").bind(id).first<{ teacher_id: string; class_date: string }>();
  if (!k) return false;
  const [mon, sun] = weekOf(k.class_date);
  try {
    const [, res] = await db.batch([
      // A restored automatic class must use any dated rate changed while it was voided.
      db.prepare(`UPDATE teacher_classes SET pay_cents = ${ATTENDANCE_PAY_SQL("teacher_classes.teacher_id", "teacher_classes.class_date", "teacher_classes.people")}
        WHERE id = ? AND voided_at IS NOT NULL AND ${editableBy(isAdmin)} AND cancelled = 0 AND pay_custom = 0 AND people IS NOT NULL
          AND (SELECT pay_scheme FROM teachers WHERE id = teacher_classes.teacher_id) = 'per_class_tiered'`).bind(id),
      db.prepare(`UPDATE teacher_classes SET voided_at = NULL WHERE id = ? AND voided_at IS NOT NULL AND ${editableBy(isAdmin)}`).bind(id),
      // If the week got paid through another class meanwhile, this one comes back at 0.
      db.prepare(
        `UPDATE teacher_classes SET pay_cents = 0 WHERE id = ?1 AND pay_cents > 0
           AND (SELECT pay_scheme FROM teachers WHERE id = ?2) = 'weekly_fixed'
           AND EXISTS (SELECT 1 FROM teacher_classes WHERE teacher_id = ?2 AND id <> ?1 AND voided_at IS NULL AND pay_cents > 0 AND class_date BETWEEN ?3 AND ?4)`,
      ).bind(id, k.teacher_id, mon, sun),
    ]);
    return res.meta.changes > 0;
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return false; // the slot was recorded again meanwhile
    throw e;
  }
}
