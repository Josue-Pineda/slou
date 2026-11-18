import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { tz } from "./util";

// Card fees: what the bank keeps from card payments at the front desk.
// The admin pastes the text of the bank statement (BBVA "Maestra PyME") from the
// month's close in Resumen; every terminal movement is read and kept: card sales
// deposited, the discount rate ("APLI TASA DE DES") and its VAT, AMEX and
// international fees, and the bank's own service fees.
// The terminal's fees (with VAT) are not an expense: they make the card sales'
// net smaller. monthTotals subtracts them from the month's income (cardFeesByMonth),
// and the month's sheet shows them as one line, gross "—", net negative. Until a
// month's statement is in, its fee is estimated from the latest statement's rate
// on the card sales Slou recorded (Nueva venta and Fitune's front desk), marked
// as such. The bank's service fees, which no card sale causes, are booked as one
// variable expense of the month ("Comisiones bancarias").
// The detail also lines the terminal's deposits up, day by day, with the card
// sales Slou recorded, so a sale charged at the terminal but recorded as cash,
// or not recorded, stands out.

type Ctx = Context<AppEnv>;
export type CardType = "debit" | "credit" | "amex" | "international" | "bank";
export type MovementKind = "sale" | "fee" | "vat";
export type Movement = { lineNo: number; operOn: string; settledOn: string; cardType: CardType; kind: MovementKind; amountCents: number; description: string };
export type ParsedStatement = { bank: string; period: string; periodFrom: string; periodTo: string; printedFeesCents: number | null; movements: Movement[] };

const MONTHS: Record<string, string> = { ENE: "01", FEB: "02", MAR: "03", ABR: "04", MAY: "05", JUN: "06", JUL: "07", AGO: "08", SEP: "09", SEPT: "09", OCT: "10", NOV: "11", DIC: "12" };
// Statement descriptions, most specific first: [pattern, card type, kind].
const RULES: [RegExp, CardType, MovementKind][] = [
  [/^IVA TASA DE DESC? CREDITO/, "credit", "vat"],
  [/^IVA TASA DE DESC? DEBITO/, "debit", "vat"],
  [/^APLI TASA DE DESC? CREDITO/, "credit", "fee"],
  [/^APLI TASA DE DESC? DEBITO/, "debit", "fee"],
  [/^VENTAS? CREDITO/, "credit", "sale"],
  [/^VENTAS? DEBITO/, "debit", "sale"],
  [/^IVA COM\.? VTAS?\.? NAL\.? AMEX/, "amex", "vat"],
  [/^COM\.? VTAS?\.? NAL\.? AMEX/, "amex", "fee"],
  [/^VENTAS? NAL\.? AMEX/, "amex", "sale"],
  [/^IVA COM\.? VTAS? TDC INTER/, "international", "vat"],
  [/^COM\.? VTAS? TDC INTER/, "international", "fee"],
  [/^VENTAS? TDC INTER/, "international", "sale"],
  [/^IVA COM(ISION)?\b/, "bank", "vat"],
  [/^(COM(ISION)?\b|SERV BANCA)/, "bank", "fee"],
];
const cents = (s: string) => Math.round(Number(s.replace(/,/g, "")) * 100);

// Reads the pasted statement text. Each movement line starts with the operation
// and settlement dates ("05/OCT 05/OCT VENTAS DEBITO 300.00"); its first amount
// is the movement, any later ones are running balances. Lines that are not card
// sales or fees (transfers, payments) are skipped. Returns null when the text
// has no "Periodo DEL dd/mm/yyyy AL dd/mm/yyyy".
export function parseStatement(text: string): ParsedStatement | null {
  const flat = text.replace(/\r/g, "");
  const p = /DEL\s+(\d{2})\/(\d{2})\/(\d{4})\s+AL\s+(\d{2})\/(\d{2})\/(\d{4})/i.exec(flat);
  if (!p) return null;
  const periodFrom = `${p[3]}-${p[2]}-${p[1]}`, periodTo = `${p[6]}-${p[5]}-${p[4]}`;
  const printed = /Total Comisiones\s+([\d,]+\.\d{2})/i.exec(flat);
  // A date in the statement: the year of the period end, or the one before for
  // a December movement in a January statement.
  const dateOf = (dd: string, mon: string) => {
    const mm = MONTHS[mon.toUpperCase()];
    if (!mm) return null;
    const year = Number(p[6]) - (mm > p[5] ? 1 : 0);
    return `${year}-${mm}-${dd}`;
  };
  const movements: Movement[] = [];
  for (const raw of flat.split("\n")) {
    const line = raw.trim().replace(/\s+/g, " ");
    const m = /^(\d{2})\/([A-Za-z]{3,4}) (\d{2})\/([A-Za-z]{3,4}) (.+?) ([\d,]+\.\d{2})(?: |$)/.exec(line);
    if (!m) continue;
    const description = m[5].trim().toUpperCase();
    const rule = RULES.find(([re]) => re.test(description));
    if (!rule) continue;
    const operOn = dateOf(m[1], m[2]), settledOn = dateOf(m[3], m[4]);
    if (!operOn || !settledOn) continue;
    movements.push({ lineNo: movements.length + 1, operOn, settledOn, cardType: rule[1], kind: rule[2], amountCents: cents(m[6]), description: description.slice(0, 80) });
  }
  return { bank: /BBVA/i.test(flat) ? "BBVA" : "Banco", period: periodTo.slice(0, 7), periodFrom, periodTo, printedFeesCents: printed ? cents(printed[1]) : null, movements };
}

// Totals per card type, and for the whole statement.
export function statementTotals(movements: Pick<Movement, "cardType" | "kind" | "amountCents">[]) {
  const types: CardType[] = ["debit", "credit", "amex", "international", "bank"];
  const byType = types.map((cardType) => {
    const of = (kind: MovementKind) => movements.filter((m) => m.cardType === cardType && m.kind === kind).reduce((n, m) => n + m.amountCents, 0);
    const sales = of("sale"), fee = of("fee"), vat = of("vat");
    return { cardType, sales, deposits: movements.filter((m) => m.cardType === cardType && m.kind === "sale").length, fee, vat, net: sales - fee - vat };
  }).filter((t) => t.sales || t.fee || t.vat);
  const sum = (k: "sales" | "fee" | "vat") => byType.reduce((n, t) => n + t[k], 0);
  const terminal = byType.filter((t) => t.cardType !== "bank");
  const tSum = (k: "sales" | "fee" | "vat") => terminal.reduce((n, t) => n + t[k], 0);
  return {
    byType,
    salesCents: sum("sales"), feeCents: sum("fee"), vatCents: sum("vat"),
    terminalFeeCents: tSum("fee"), terminalVatCents: tSum("vat"),
    netDepositedCents: tSum("sales") - tSum("fee") - tSum("vat"),
    // Fee + VAT over what was charged at the terminal (the bank's service fees are apart).
    effectivePpm: tSum("sales") ? Math.round(((tSum("fee") + tSum("vat")) * 1_000_000) / tSum("sales")) : null,
  };
}

const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const MONTH_NAME = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const conceptOf = (bank: string, period: string) => `Servicios bancarios ${bank} · ${MONTH_NAME[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;

// Card sales Slou recorded, per day: Nueva venta (sales.payment_method = 'card')
// and Fitune's front desk (fitune_sales pos/card, paid). Online sales through
// Stripe are not here: they never touch the terminal.
async function recordedCardSales(c: Ctx, from: string, to: string) {
  const off = tz(c.env);
  const rows = await c.env.DB.prepare(
    `SELECT day, SUM(slou) AS slouCents, SUM(fitune) AS fituneCents FROM (
       SELECT date(created_at, '${off}') AS day, total_cents AS slou, 0 AS fitune FROM sales
        WHERE voided_at IS NULL AND payment_method = 'card' AND date(created_at, '${off}') BETWEEN ?1 AND ?2
       UNION ALL
       SELECT paid_on, 0, amount_cents FROM fitune_sales WHERE channel = 'pos' AND method = 'card' AND status = 'paid' AND paid_on BETWEEN ?1 AND ?2
     ) GROUP BY day ORDER BY day`,
  ).bind(from, to).all<{ day: string; slouCents: number; fituneCents: number }>();
  return rows.results;
}

// The terminal's fee (with VAT) of each month from `from` to `to`: the month's
// statement when it is in; else the rate of the latest earlier statement on the
// card sales Slou recorded that month, marked estimated; else nothing.
export type CardFee = { cents: number; estimated: boolean; chargedCents: number; ppm: number | null; basedOn: string | null };
export async function cardFeesByMonth(db: D1Database, from: string, to: string, off: string) {
  const [stmts, recorded] = await db.batch([
    db.prepare(
      `SELECT s.period, SUM(CASE WHEN m.kind = 'sale' THEN m.amount_cents ELSE 0 END) AS sales, SUM(CASE WHEN m.kind <> 'sale' THEN m.amount_cents ELSE 0 END) AS fees
       FROM card_statements s JOIN card_movements m ON m.statement_id = s.id
       WHERE s.voided_at IS NULL AND m.card_type <> 'bank' AND s.period <= ? GROUP BY s.period ORDER BY s.period`,
    ).bind(to),
    db.prepare(
      `SELECT month, SUM(cents) AS cents FROM (
         SELECT strftime('%Y-%m', created_at, '${off}') AS month, total_cents AS cents FROM sales WHERE voided_at IS NULL AND payment_method = 'card'
         UNION ALL SELECT substr(paid_on, 1, 7), amount_cents FROM fitune_sales WHERE channel = 'pos' AND method = 'card' AND status = 'paid'
       ) WHERE month BETWEEN ? AND ? GROUP BY month`,
    ).bind(from, to),
  ]);
  const actual = (stmts.results as { period: string; sales: number; fees: number }[]).filter((r) => r.sales > 0);
  const rec = new Map((recorded.results as { month: string; cents: number }[]).map((r) => [r.month, r.cents]));
  const out = new Map<string, CardFee>();
  for (let m = from; m <= to; m = nextMonth(m)) {
    const own = actual.find((r) => r.period === m);
    const prior = [...actual].reverse().find((r) => r.period < m);
    const ppmOf = (r: { sales: number; fees: number }) => Math.round((r.fees * 1_000_000) / r.sales);
    if (own) out.set(m, { cents: own.fees, estimated: false, chargedCents: own.sales, ppm: ppmOf(own), basedOn: m });
    else if (prior && rec.get(m)) out.set(m, { cents: Math.round((rec.get(m)! * ppmOf(prior)) / 1_000_000), estimated: true, chargedCents: rec.get(m)!, ppm: ppmOf(prior), basedOn: prior.period });
    else out.set(m, { cents: 0, estimated: false, chargedCents: rec.get(m) ?? 0, ppm: null, basedOn: null });
  }
  return out;
}
const nextMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 1)).toISOString().slice(0, 7);

const shiftDay = (d: string, by: number) => new Date(Date.parse(`${d}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);

export function registerCardFeeRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");

  // The month's statement (if one was pasted), its totals, and the day-by-day
  // match against the card sales Slou recorded. Without a statement, the rate
  // of the latest one gives the fee to expect on this month's recorded sales.
  app.get("/admin/finance/card", admin, async (c) => {
    const month = c.req.query("month");
    if (!isMonth(month)) return c.json({ error: "invalid_period" }, 400);
    const db = c.env.DB;
    const stmt = await db.prepare(
      `SELECT s.id, s.bank, s.period, s.period_from AS periodFrom, s.period_to AS periodTo, s.printed_fees_cents AS printedFeesCents,
              s.expense_id AS expenseId, s.created_at AS createdAt
       FROM card_statements s
       WHERE s.voided_at IS NULL AND s.period = ? ORDER BY s.created_at DESC LIMIT 1`,
    ).bind(month).first<{ id: string; bank: string; period: string; periodFrom: string; periodTo: string; printedFeesCents: number | null; expenseId: string | null; createdAt: string }>();
    const from = stmt?.periodFrom ?? `${month}-01`, to = stmt?.periodTo ?? monthEnd(month);
    const movements = stmt
      ? (await db.prepare(
          `SELECT line_no AS lineNo, oper_on AS operOn, settled_on AS settledOn, card_type AS cardType, kind, amount_cents AS amountCents, description
           FROM card_movements WHERE statement_id = ? ORDER BY line_no`,
        ).bind(stmt.id).all<Movement>()).results
      : [];
    // Recorded sales start a few days early: a sale on the last days of the
    // previous month is deposited in this one.
    const recorded = await recordedCardSales(c, shiftDay(from, -4), to);
    const recordedIn = recorded.filter((r) => r.day >= from && r.day <= to);
    const recordedCents = recordedIn.reduce((n, r) => n + r.slouCents + r.fituneCents, 0);
    const days = new Map<string, { day: string; slouCents: number; fituneCents: number; terminalCents: number; deposits: number }>();
    const dayRow = (day: string) => days.get(day) ?? days.set(day, { day, slouCents: 0, fituneCents: 0, terminalCents: 0, deposits: 0 }).get(day)!;
    for (const r of recorded) Object.assign(dayRow(r.day), { slouCents: r.slouCents, fituneCents: r.fituneCents });
    for (const m of movements) if (m.kind === "sale") { const d = dayRow(m.settledOn); d.terminalCents += m.amountCents; d.deposits += 1; }
    const latest = stmt ? null : await db.prepare(
      `SELECT s.id, s.period FROM card_statements s WHERE s.voided_at IS NULL AND s.period < ? ORDER BY s.period DESC LIMIT 1`,
    ).bind(month).first<{ id: string; period: string }>();
    let expected: { basedOn: string; effectivePpm: number; feeCents: number } | null = null;
    if (latest) {
      const prev = statementTotals((await db.prepare("SELECT card_type AS cardType, kind, amount_cents AS amountCents FROM card_movements WHERE statement_id = ?")
        .bind(latest.id).all<Movement>()).results);
      if (prev.effectivePpm) expected = { basedOn: latest.period, effectivePpm: prev.effectivePpm, feeCents: Math.round((recordedCents * prev.effectivePpm) / 1_000_000) };
    }
    const totals = statementTotals(movements);
    return c.json({
      month,
      statement: stmt ? { ...stmt, readFeesMatch: stmt.printedFeesCents === null ? null : stmt.printedFeesCents === totals.feeCents } : null,
      totals,
      movements,
      recordedCents,
      // Terminal deposits in the period minus recorded card sales in it: what
      // the terminal charged that Slou has no card sale for (edges aside).
      gapCents: stmt ? totals.byType.filter((t) => t.cardType !== "bank").reduce((n, t) => n + t.sales, 0) - recordedCents : null,
      days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
      expected,
    });
  });

  // Reads pasted statement text without saving it, so the admin sees what was
  // understood (and whether the fees add up to the printed total) first.
  app.post("/admin/finance/card/preview", admin, async (c) => {
    const b = await c.req.json<{ text?: string }>();
    const parsed = typeof b.text === "string" && b.text.length <= 400_000 ? parseStatement(b.text) : null;
    if (!parsed) return c.json({ error: "statement_unreadable" }, 400);
    if (!parsed.movements.length) return c.json({ error: "statement_no_card_movements" }, 400);
    const totals = statementTotals(parsed.movements);
    return c.json({ ...parsed, totals, readFeesMatch: parsed.printedFeesCents === null ? null : parsed.printedFeesCents === totals.feeCents });
  });

  // Saves a statement: its movements, and its fees as one expense of the month.
  // A previous statement of the same month (and its expense) is voided in the
  // same batch, so pasting it again corrects it.
  app.post("/admin/finance/card", admin, async (c) => {
    const b = await c.req.json<{ text?: string }>();
    const parsed = typeof b.text === "string" && b.text.length <= 400_000 ? parseStatement(b.text) : null;
    if (!parsed) return c.json({ error: "statement_unreadable" }, 400);
    if (!parsed.movements.length) return c.json({ error: "statement_no_card_movements" }, 400);
    const totals = statementTotals(parsed.movements);
    if (parsed.printedFeesCents !== null && parsed.printedFeesCents !== totals.feeCents) return c.json({ error: "statement_fees_mismatch", read: totals.feeCents, printed: parsed.printedFeesCents }, 409);
    const db = c.env.DB;
    const at = now(), userId = c.get("user").id;
    const id = crypto.randomUUID();
    // Only the bank's service fees are an expense; the terminal's lower the card sales' net.
    const bankFees = totals.feeCents + totals.vatCents - totals.terminalFeeCents - totals.terminalVatCents;
    const bankVat = totals.vatCents - totals.terminalVatCents;
    const expenseId = bankFees > 0 ? crypto.randomUUID() : null;
    const stmts = [
      db.prepare(`UPDATE expenses SET voided_at = ?1 WHERE voided_at IS NULL AND id IN (SELECT expense_id FROM card_statements WHERE period = ?2 AND voided_at IS NULL)`).bind(at, parsed.period),
      db.prepare("UPDATE card_statements SET voided_at = ? WHERE period = ? AND voided_at IS NULL").bind(at, parsed.period),
    ];
    if (expenseId) {
      stmts.push(db.prepare(
        `INSERT INTO expenses (id, kind, category, category_id, concept, period, spent_on, amount_cents, paid_from, account_id, note, vat_cents, created_by, created_at)
         SELECT ?1, 'variable', k.name, k.id, ?2, ?3, ?4, ?5, a.name, a.id, ?6, ?7, ?8, ?9
         FROM expense_categories k, money_accounts a WHERE k.id = 'cat-comisiones' AND a.id = 'acc-slou'`,
      ).bind(expenseId, conceptOf(parsed.bank, parsed.period), parsed.period, parsed.periodTo, bankFees,
        `Estado de cuenta ${parsed.periodFrom} a ${parsed.periodTo}. La comisión de la terminal se resta de las ventas con tarjeta.`,
        bankVat, userId, at));
    }
    stmts.push(db.prepare(
      `INSERT INTO card_statements (id, bank, period, period_from, period_to, printed_fees_cents, expense_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, parsed.bank, parsed.period, parsed.periodFrom, parsed.periodTo, parsed.printedFeesCents, expenseId, userId, at));
    // D1 takes at most 100 bound values per statement: 12 rows of 8 at a time.
    for (let i = 0; i < parsed.movements.length; i += 12) {
      const rows = parsed.movements.slice(i, i + 12);
      stmts.push(db.prepare(
        `INSERT INTO card_movements (statement_id, line_no, oper_on, settled_on, card_type, kind, amount_cents, description) VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
      ).bind(...rows.flatMap((m) => [id, m.lineNo, m.operOn, m.settledOn, m.cardType, m.kind, m.amountCents, m.description])));
    }
    await db.batch(stmts);
    return c.json({ id, period: parsed.period, expenseId, totals });
  });

  // Removes the month's statement and its expense (nothing is deleted).
  app.post("/admin/finance/card/:id/void", admin, async (c) => {
    const db = c.env.DB;
    const s = await db.prepare("SELECT expense_id AS expenseId FROM card_statements WHERE id = ? AND voided_at IS NULL").bind(c.req.param("id")).first<{ expenseId: string | null }>();
    if (!s) return c.json({ error: "not_found" }, 404);
    const at = now();
    await db.batch([
      db.prepare("UPDATE card_statements SET voided_at = ? WHERE id = ?").bind(at, c.req.param("id")),
      db.prepare("UPDATE expenses SET voided_at = ? WHERE id = ? AND voided_at IS NULL").bind(at, s.expenseId),
    ]);
    return c.json({ ok: true });
  });
}

// Is there a live statement for the month? (the month's close checks it)
export async function hasCardStatement(db: D1Database, month: string) {
  return !!(await db.prepare("SELECT 1 FROM card_statements WHERE period = ? AND voided_at IS NULL").bind(month).first());
}
