import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isMonth, platformIncome, shiftMonth } from "./finance";
import { classGroupRateSQL } from "./class-catalogs";
import { invoiceMath, monthTaxes, ratesFor, splitWithVat, vatWithinRounding, type InvoiceKind } from "./tax";
import { isDate, localToday, tz } from "./util";
import { syncStatus } from "./platform-checkins";

// Finanzas → Facturas (invoices the studio issued, with their taxes) and
// Finanzas → Plataformas (visits per platform against what each one paid).

type Ctx = Context<AppEnv>;
const bad = (c: Ctx, error: string, status: 400 | 404 | 409 = 400) => c.json({ error }, status);
const monthOf = (c: Ctx) => { const m = c.req.query("month"); return isMonth(m) ? m : localToday(c.env).slice(0, 7); };
const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z\d]{3}$/;
const CODE = /^[A-Z\d]{2,8}$/;   // SAT catalog keys: régimen, uso CFDI, clave de unidad...
const ZIP = /^\d{5}$/;
export const GLOBAL_CUSTOMER = "txc-publico";
const RESICO_YEAR_LIMIT = 350_000_000;   // LISR 113-E: 3.5 million a year
const validAmount = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 100_000_000;
const cleanUuid = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase().slice(0, 36) : "") || null;
// How each customer's invoice amount is worked out (migration 0047), and how it is paid.
const CALCULATORS = ["classes", "visits", "totalpass", "pending"];
const PAYMENT_METHODS = ["PUE", "PPD"];
const opt = (v: unknown, re: RegExp) => (typeof v === "string" && v.trim() ? (re.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : undefined) : null);

function customerInput(b: Record<string, unknown>) {
  const name = typeof b.name === "string" ? b.name.trim().toUpperCase().slice(0, 120) : "";
  if (!name) return { error: "invalid_name" } as const;
  const rfc = opt(b.rfc, RFC);
  if (rfc === undefined) return { error: "invalid_rfc" } as const;
  if (b.kind !== "moral" && b.kind !== "general") return { error: "invalid_kind" } as const;
  const [regime, cfdiUse, productKey, unitKey, zip] = [opt(b.regime, CODE), opt(b.cfdiUse, CODE), opt(b.productKey, CODE), opt(b.unitKey, CODE), opt(b.zip, ZIP)];
  if ([regime, cfdiUse, productKey, unitKey, zip].includes(undefined)) return { error: "invalid_code" } as const;
  const concept = typeof b.concept === "string" ? b.concept.trim().slice(0, 200) || null : null;
  const sourceId = typeof b.sourceId === "string" && b.sourceId ? b.sourceId : null;
  const calculator = b.calculator || null;
  if (calculator !== null && (typeof calculator !== "string" || !CALCULATORS.includes(calculator))) return { error: "invalid_calculator" } as const;
  const paymentMethod = b.paymentMethod ?? "PUE";
  if (typeof paymentMethod !== "string" || !PAYMENT_METHODS.includes(paymentMethod)) return { error: "invalid_payment_method" } as const;
  return { name, rfc, kind: b.kind, retainsVat: b.kind === "moral" && b.retainsVat ? 1 : 0, regime, zip, cfdiUse, productKey, unitKey, concept, sourceId, calculator, paymentMethod };
}

// The platforms a visit can come through, and the income source each one pays into.
const PLATFORM_NAMES: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", classpass: "ClassPass", koltin: "Koltin" };

export function registerInvoiceRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");

  // The month as the SAT sees it (RESICO, cash basis): ISR and VAT are paid on
  // invoices collected in the month (LISR 113-E, LIVA 1o.-B and 5-D), so the
  // list shows the month's invoices plus whatever is still open from before.
  app.get("/admin/invoices", admin, async (c) => {
    const month = monthOf(c);
    const db = c.env.DB;
    const off = tz(c.env);
    const year = month.slice(0, 4);
    const [list, customers, issuer, collected, credit, ytd, counter, globals, openIncome, classes] = await db.batch([
      db.prepare(
        `SELECT i.id, i.issued_on AS issuedOn, i.period, i.customer, i.rfc, i.kind, i.customer_id AS customerId, i.source_id AS sourceId, s.name AS source, i.concept,
                i.subtotal_cents AS subtotalCents, i.vat_cents AS vatCents, i.vat_ppm AS vatPpm, i.isr_ret_ppm AS isrRetPpm, i.vat_ret_ppm AS vatRetPpm,
                i.payment_method AS paymentMethod, i.payment_uuid AS paymentUuid, i.uuid, i.paid_on AS paidOn, i.income_entry_id AS incomeEntryId, i.note, i.voided_at AS voidedAt,
                COALESCE(e.amount_cents, i.received_cents) AS receivedCents, i.withholdings_confirmed AS withholdingsConfirmed
         FROM invoices i LEFT JOIN income_sources s ON s.id = i.source_id LEFT JOIN income_entries e ON e.id = i.income_entry_id AND e.voided_at IS NULL
         WHERE i.period = ?1 OR substr(i.paid_on, 1, 7) = ?1 OR (i.paid_on IS NULL AND i.voided_at IS NULL AND i.period < ?1)
         ORDER BY i.period, i.issued_on, i.created_at`,
      ).bind(month),
      db.prepare(
        `SELECT t.id, t.name, t.rfc, t.kind, t.retains_vat AS retainsVat, t.regime, t.zip, t.cfdi_use AS cfdiUse, t.product_key AS productKey, t.unit_key AS unitKey,
                t.concept, t.source_id AS sourceId, s.name AS sourceName, t.calculator, t.payment_method AS paymentMethod, t.active
         FROM tax_customers t LEFT JOIN income_sources s ON s.id = t.source_id ORDER BY t.active DESC, t.kind DESC, t.name`,
      ),
      db.prepare("SELECT value FROM studio_settings WHERE key = 'tax_issuer'"),
      db.prepare(
        `SELECT i.subtotal_cents AS subtotalCents, i.vat_cents AS vatCents, i.vat_ppm AS vatPpm, i.isr_ret_ppm AS isrRetPpm, i.vat_ret_ppm AS vatRetPpm,
                COALESCE(e.amount_cents, i.received_cents) AS receivedCents, i.withholdings_confirmed AS withholdingsConfirmed
         FROM invoices i LEFT JOIN income_entries e ON e.id = i.income_entry_id AND e.voided_at IS NULL
         WHERE i.voided_at IS NULL AND substr(i.paid_on, 1, 7) = ?`,
      ).bind(month),
      // Creditable VAT: what the studio paid this month on its own invoiced expenses.
      db.prepare(
        `SELECT COALESCE(SUM(vat_cents), 0) AS cents, COUNT(vat_cents) AS n FROM expenses
         WHERE voided_at IS NULL AND vat_cents IS NOT NULL AND COALESCE(substr(spent_on, 1, 7), period) = ?`,
      ).bind(month),
      db.prepare(
        `SELECT COALESCE(SUM(subtotal_cents), 0) AS cents FROM invoices
         WHERE voided_at IS NULL AND substr(paid_on, 1, 4) = ? AND substr(paid_on, 1, 7) <= ?`,
      ).bind(year, month),
      db.prepare(
        `SELECT COALESCE(SUM(total_cents), 0) AS cents, COUNT(*) AS n FROM sales
         WHERE voided_at IS NULL AND total_cents > 0 AND strftime('%Y-%m', created_at, '${off}') = ?`,
      ).bind(month),
      db.prepare(
        `SELECT subtotal_cents AS subtotalCents, vat_cents AS vatCents, vat_ppm AS vatPpm FROM invoices
         WHERE voided_at IS NULL AND customer_id = '${GLOBAL_CUSTOMER}' AND period = ?`,
      ).bind(month),
      // Income already recorded that an open invoice can be matched to.
      db.prepare(
        `SELECT e.id, e.source_id AS sourceId, e.period, e.received_on AS receivedOn, e.amount_cents AS amountCents
         FROM income_entries e
         WHERE e.voided_at IS NULL AND e.period >= ?
           AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.income_entry_id = e.id AND i.voided_at IS NULL)
         ORDER BY e.period, e.received_on`,
      ).bind(shiftMonth(month, -3)),
      // For the per-class calculator (Koltin): classes given in the month and the
      // rate in force at its end (class_group_rates keeps the history).
      db.prepare(
        `SELECT s.id AS sourceId, COALESCE(${classGroupRateSQL("?2")}, 0) AS rateCents,
                (SELECT COUNT(*) FROM teacher_classes k WHERE k.source_id = s.id AND k.voided_at IS NULL AND k.cancelled = 0 AND substr(k.class_date, 1, 7) = ?1) AS classes
         FROM income_sources s WHERE s.class_rate_cents IS NOT NULL`,
      ).bind(month, `${month}-31`),
    ]);
    type R = { subtotalCents: number; vatCents: number | null; vatPpm: number; isrRetPpm: number; vatRetPpm: number; receivedCents: number | null; withholdingsConfirmed: number };
    const sums = (collected.results as R[]).reduce((t, r) => {
      const m = invoiceMath(r.subtotalCents, { vat: r.vatPpm, isrRet: r.isrRetPpm, vatRet: r.vatRetPpm }, r.vatCents);
      const pending = !r.withholdingsConfirmed && (r.receivedCents ?? m.total) > m.total && m.isrRet + m.vatRet > 0;
      return { subtotal: t.subtotal + m.subtotal, vat: t.vat + m.vat, isrRet: t.isrRet + (pending ? 0 : m.isrRet), vatRet: t.vatRet + (pending ? 0 : m.vatRet), count: t.count + 1, pendingWithholdings: t.pendingWithholdings + Number(pending) };
    }, { subtotal: 0, vat: 0, isrRet: 0, vatRet: 0, count: 0, pendingWithholdings: 0 });
    const cr = credit.results[0] as { cents: number; n: number };
    // The bracket is picked by the month's collected income without VAT (LISR 113-E).
    const taxes = monthTaxes({ ...sums, vatCredit: cr.cents });
    const ct = counter.results[0] as { cents: number; n: number };
    const globalCents = (globals.results as { subtotalCents: number; vatCents: number | null; vatPpm: number }[]).reduce((t, g) => t + g.subtotalCents + (g.vatCents ?? Math.round((g.subtotalCents * g.vatPpm) / 1_000_000)), 0);
    const iss = issuer.results[0] as { value: string } | undefined;
    return c.json({
      month,
      invoices: list.results,
      customers: customers.results,
      issuer: iss ? JSON.parse(iss.value) : null,
      taxes: { ...sums, ...taxes, vatCredit: cr.cents, vatCreditCount: cr.n, deadline: `${shiftMonth(month, 1)}-17` },
      year: { collectedCents: (ytd.results[0] as { cents: number }).cents, limitCents: RESICO_YEAR_LIMIT },
      counter: { salesCents: ct.cents, sales: ct.n, globalCents },
      openIncome: openIncome.results,
      classes: classes.results,
    });
  });

  app.post("/admin/invoices", admin, async (c) => {
    const b = await c.req.json<{ issuedOn?: string; period?: string; customerId?: string | null; customer?: string; rfc?: string | null; kind?: InvoiceKind; sourceId?: string | null;
      concept?: string; subtotalCents?: number; vatCents?: number | null; retainsVat?: boolean; paymentMethod?: string; uuid?: string | null; paidOn?: string | null; note?: string }>();
    if (b.customerId) {
      const t = await c.env.DB.prepare("SELECT name, rfc, kind, retains_vat AS retainsVat, source_id AS sourceId, payment_method AS paymentMethod FROM tax_customers WHERE id = ?").bind(b.customerId)
        .first<{ name: string; rfc: string | null; kind: InvoiceKind; retainsVat: number; sourceId: string | null; paymentMethod: string }>();
      if (!t) return bad(c, "customer_not_found", 404);
      Object.assign(b, { customer: t.name, rfc: t.rfc, kind: t.kind, sourceId: b.sourceId ?? t.sourceId, retainsVat: b.retainsVat ?? !!t.retainsVat, paymentMethod: b.paymentMethod ?? t.paymentMethod });
    }
    const paymentMethod = b.paymentMethod ?? "PUE";
    if (!PAYMENT_METHODS.includes(paymentMethod)) return bad(c, "invalid_payment_method");
    if (!isDate(b.issuedOn)) return bad(c, "invalid_date");
    if (!isMonth(b.period)) return bad(c, "invalid_period");
    const customer = (b.customer ?? "").trim().slice(0, 120);
    if (!customer) return bad(c, "invalid_name");
    const rfc = (b.rfc ?? "").trim().toUpperCase() || null;
    if (rfc && !RFC.test(rfc)) return bad(c, "invalid_rfc");
    if (b.kind !== "moral" && b.kind !== "general") return bad(c, "invalid_kind");
    if (!validAmount(b.subtotalCents)) return bad(c, "invalid_amount");
    if (b.paidOn && !isDate(b.paidOn)) return bad(c, "invalid_date");
    if (b.sourceId && !(await c.env.DB.prepare("SELECT 1 FROM income_sources WHERE id = ?").bind(b.sourceId).first())) return bad(c, "source_not_found", 404);
    const id = crypto.randomUUID();
    // The fiscal customer's configured rates are copied on creation.
    const rates = ratesFor(b.kind, b.retainsVat === true);
    const vatCents = b.vatCents ?? null;
    if (vatCents !== null && !(Number.isInteger(vatCents) && vatWithinRounding(b.subtotalCents!, rates.vat, vatCents))) return bad(c, "invalid_vat");
    await c.env.DB.prepare(
      `INSERT INTO invoices (id, issued_on, period, customer, rfc, kind, customer_id, source_id, concept, subtotal_cents, vat_cents, vat_ppm, isr_ret_ppm, vat_ret_ppm, payment_method, uuid, paid_on, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, b.issuedOn, b.period, customer, rfc, b.kind, b.customerId || null, b.sourceId || null, (b.concept ?? "").trim().slice(0, 200) || null, b.subtotalCents, vatCents,
      rates.vat, rates.isrRet, rates.vatRet, paymentMethod,
      cleanUuid(b.uuid), b.paidOn || null, (b.note ?? "").trim().slice(0, 200) || null, c.get("user").id, now()).run();
    return c.json({ id, paymentMethod, ...invoiceMath(b.subtotalCents!, rates, vatCents) });
  });

  // Edit an invoice: its folio fiscal once stamped, when it was collected (and
  // into which income entry), the folio of its CFDI de pago when it is PPD, or,
  // while still unstamped, its date, concept, amount and payment method.
  app.patch("/admin/invoices/:id", admin, async (c) => {
    const b = await c.req.json<{ paidOn?: string | null; uuid?: string | null; issuedOn?: string; concept?: string | null; subtotalCents?: number; vatCents?: number | null;
      retainsVat?: boolean; paymentMethod?: string; paymentUuid?: string | null; incomeEntryId?: string | null; createIncome?: boolean; receivedCents?: number; confirmWithholdings?: boolean }>();
    const db = c.env.DB;
    const inv = await db.prepare(
      `SELECT i.id, i.period, i.kind, i.source_id AS sourceId, i.concept, i.subtotal_cents AS subtotalCents, i.vat_cents AS vatCents,
              i.vat_ppm AS vatPpm, i.isr_ret_ppm AS isrRetPpm, i.vat_ret_ppm AS vatRetPpm, i.payment_method AS paymentMethod, i.uuid,
              i.paid_on AS paidOn, i.income_entry_id AS incomeEntryId, COALESCE(e.amount_cents, i.received_cents) AS receivedCents
       FROM invoices i LEFT JOIN income_entries e ON e.id = i.income_entry_id AND e.voided_at IS NULL WHERE i.id = ? AND i.voided_at IS NULL`,
    ).bind(c.req.param("id")).first<{ id: string; period: string; kind: InvoiceKind; sourceId: string | null; concept: string | null; subtotalCents: number; vatCents: number | null; vatPpm: number; isrRetPpm: number; vatRetPpm: number; paymentMethod: string; uuid: string | null; paidOn: string | null; incomeEntryId: string | null; receivedCents: number | null }>();
    if (!inv) return bad(c, "not_found", 404);
    if (b.paidOn && !isDate(b.paidOn)) return bad(c, "invalid_date");
    if (b.receivedCents !== undefined && (!b.paidOn || b.incomeEntryId || !Number.isSafeInteger(b.receivedCents) || b.receivedCents <= 0)) return bad(c, "invalid_amount");
    if (b.issuedOn !== undefined && !isDate(b.issuedOn)) return bad(c, "invalid_date");
    if (b.subtotalCents !== undefined && !validAmount(b.subtotalCents)) return bad(c, "invalid_amount");
    // A new subtotal drops a fixed VAT unless it comes with its own.
    const vatCents = b.vatCents !== undefined ? b.vatCents : b.subtotalCents !== undefined ? null : inv.vatCents;
    if (vatCents !== null && !(Number.isInteger(vatCents) && vatWithinRounding(b.subtotalCents ?? inv.subtotalCents, inv.vatPpm, vatCents))) return bad(c, "invalid_vat");
    if (b.paymentMethod !== undefined && !PAYMENT_METHODS.includes(b.paymentMethod)) return bad(c, "invalid_payment_method");
    if (b.paymentUuid && inv.paymentMethod !== "PPD" && b.paymentMethod !== "PPD") return bad(c, "not_ppd");
    const reshape = b.subtotalCents !== undefined || b.retainsVat !== undefined || b.vatCents !== undefined || b.paymentMethod !== undefined;
    if (reshape && inv.uuid && b.uuid === undefined) return bad(c, "already_stamped", 409);
    const vatRet = b.retainsVat === undefined ? inv.vatRetPpm : ratesFor(inv.kind, b.retainsVat).vatRet;
    const math = invoiceMath(b.subtotalCents ?? inv.subtotalCents, { vat: inv.vatPpm, isrRet: inv.isrRetPpm, vatRet }, vatCents);
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
    if (b.uuid !== undefined) set("uuid", cleanUuid(b.uuid));
    if (b.issuedOn !== undefined) set("issued_on", b.issuedOn);
    if (b.concept !== undefined) set("concept", (b.concept ?? "").trim().slice(0, 200) || null);
    if (b.subtotalCents !== undefined) set("subtotal_cents", b.subtotalCents);
    if (vatCents !== inv.vatCents) set("vat_cents", vatCents);
    if (b.retainsVat !== undefined) set("vat_ret_ppm", vatRet);
    if (b.paymentMethod !== undefined) set("payment_method", b.paymentMethod);
    if (b.paymentUuid !== undefined) set("payment_uuid", cleanUuid(b.paymentUuid));
    if (b.confirmWithholdings !== undefined) {
      if (typeof b.confirmWithholdings !== "boolean" || b.paidOn !== undefined || !inv.paidOn || (inv.receivedCents ?? 0) <= math.total || math.isrRet + math.vatRet === 0) return bad(c, "withholdings_not_pending");
      set("withholdings_confirmed", Number(b.confirmWithholdings));
    }
    const stmts = [];
    if (b.paidOn !== undefined) {
      let received = b.receivedCents ?? null;
      if (b.paidOn && inv.incomeEntryId && (b.createIncome || b.incomeEntryId)) return bad(c, "invoice_income_linked", 409);
      set("paid_on", b.paidOn || null);
      if (!b.paidOn) set("income_entry_id", null);
      else if (b.incomeEntryId) {
        const e = await db.prepare(`SELECT source_id AS sourceId, period, received_on AS receivedOn, amount_cents AS amountCents FROM income_entries e
          WHERE id = ? AND voided_at IS NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.income_entry_id = e.id AND i.voided_at IS NULL)`)
          .bind(b.incomeEntryId).first<{ sourceId: string; period: string; receivedOn: string | null; amountCents: number }>();
        if (!e) return bad(c, "income_not_found", 404);
        if (e.sourceId !== inv.sourceId || e.period !== inv.period || (e.receivedOn && e.receivedOn !== b.paidOn)) return bad(c, "invoice_income_mismatch");
        if (e.amountCents < math.total) return bad(c, "invoice_payment_short");
        received = e.amountCents;
        set("income_entry_id", b.incomeEntryId);
      } else if (b.createIncome) {
        if (!inv.sourceId) return bad(c, "no_source");
        received ??= math.total;
        const eid = crypto.randomUUID();
        stmts.push(db.prepare(
          `INSERT INTO income_entries (id, source_id, period, received_on, amount_cents, note, created_by, created_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ? AND voided_at IS NULL AND income_entry_id IS NULL)`,
        ).bind(eid, inv.sourceId, inv.period, b.paidOn, received, `Factura${inv.concept ? ` ${inv.concept}` : ""}`.slice(0, 200), c.get("user").id, now(), inv.id));
        set("income_entry_id", eid);
      }
      if (received !== null && received < math.total) return bad(c, "invoice_payment_short");
      if (!b.paidOn || received !== null) set("received_cents", received);
      if (!b.paidOn || b.paidOn !== inv.paidOn || (received !== null && received !== inv.receivedCents)) set("withholdings_confirmed", 0);
    }
    if (!sets.length) return bad(c, "nothing_to_change");
    const linking = b.paidOn && (b.createIncome || b.incomeEntryId);
    const linkExisting = linking && b.incomeEntryId;
    const available = linkExisting ? " AND NOT EXISTS (SELECT 1 FROM invoices other WHERE other.income_entry_id = ? AND other.voided_at IS NULL)" : "";
    stmts.push(db.prepare(`UPDATE invoices SET ${sets.join(", ")} WHERE id = ? AND voided_at IS NULL${linking ? " AND income_entry_id IS NULL" : ""}${available}`)
      .bind(...vals, inv.id, ...(linkExisting ? [linkExisting] : [])));
    const committed = await db.batch(stmts);
    return committed.at(-1)?.meta.changes ? c.json({ ok: true }) : bad(c, "invoice_income_linked", 409);
  });

  app.post("/admin/invoices/:id/void", admin, async (c) => {
    const res = await c.env.DB.prepare("UPDATE invoices SET voided_at = ? WHERE id = ? AND voided_at IS NULL").bind(now(), c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });
  app.post("/admin/invoices/:id/restore", admin, async (c) => {
    const res = await c.env.DB.prepare("UPDATE invoices SET voided_at = NULL WHERE id = ?").bind(c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  // Customers the studio invoices, with what the SAT portal asks for.
  app.post("/admin/invoices/customers", admin, async (c) => {
    const v = customerInput(await c.req.json());
    if ("error" in v) return bad(c, v.error as string);
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO tax_customers (id, name, rfc, kind, retains_vat, regime, zip, cfdi_use, product_key, unit_key, concept, source_id, calculator, payment_method, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, v.name, v.rfc, v.kind, v.retainsVat, v.regime, v.zip, v.cfdiUse, v.productKey, v.unitKey, v.concept, v.sourceId, v.calculator, v.paymentMethod, now()).run();
    return c.json({ id });
  });
  app.patch("/admin/invoices/customers/:id", admin, async (c) => {
    const body = await c.req.json<Record<string, unknown>>();
    const v = customerInput(body);
    if ("error" in v) return bad(c, v.error as string);
    const res = await c.env.DB.prepare(
      `UPDATE tax_customers SET name = ?, rfc = ?, kind = ?, retains_vat = ?, regime = ?, zip = ?, cfdi_use = ?, product_key = ?, unit_key = ?, concept = ?, source_id = ?,
              calculator = ?, payment_method = ?, active = ? WHERE id = ?`,
    ).bind(v.name, v.rfc, v.kind, v.retainsVat, v.regime, v.zip, v.cfdiUse, v.productKey, v.unitKey, v.concept, v.sourceId, v.calculator, v.paymentMethod, body.active === false ? 0 : 1, c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  app.put("/admin/invoices/issuer", admin, async (c) => {
    const b = await c.req.json<{ name?: string; rfc?: string; regime?: string; zip?: string }>();
    const name = (b.name ?? "").trim().toUpperCase().slice(0, 120);
    const rfc = (b.rfc ?? "").trim().toUpperCase();
    if (!name) return bad(c, "invalid_name");
    if (!RFC.test(rfc)) return bad(c, "invalid_rfc");
    if (!CODE.test(b.regime ?? "") || !ZIP.test(b.zip ?? "")) return bad(c, "invalid_code");
    const value = JSON.stringify({ name, rfc, regime: b.regime, zip: b.zip });
    await c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES ('tax_issuer', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(value).run();
    return c.json({ ok: true });
  });

  // Platform check: classes taken through each platform in the month (from the
  // Fitune import and from bookings in the app), who took them, and what the
  // platform paid, so a short payment shows up.
  app.get("/admin/finance/platforms", admin, async (c) => {
    const month = monthOf(c);
    const db = c.env.DB;
    const today = localToday(c.env);
    const [[visits, people, income, unknown, counted, checks], pi] = await Promise.all([
      db.batch([
        db.prepare(
          `SELECT platform, SUM(status = 'attended') AS visits, SUM(status = 'no_show') AS noShows, COUNT(DISTINCT CASE WHEN status = 'attended' THEN user_id END) AS clients
           FROM client_visits WHERE platform IS NOT NULL AND substr(class_date, 1, 7) = ? GROUP BY platform`,
        ).bind(month),
        db.prepare(
          `SELECT v.platform, v.user_id AS id, TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name, COUNT(*) AS visits
           FROM client_visits v JOIN users u ON u.id = v.user_id
           WHERE v.platform IS NOT NULL AND v.status = 'attended' AND substr(v.class_date, 1, 7) = ?
           GROUP BY v.platform, v.user_id ORDER BY visits DESC, name`,
        ).bind(month),
        db.prepare(
          `SELECT s.id, s.name, s.visit_rate_cents AS visitRateCents, s.visit_net_cents AS visitNetCents,
                  CASE WHEN s.class_rate_cents IS NOT NULL THEN COALESCE(${classGroupRateSQL("?2")}, s.class_rate_cents) END AS classRateCents,
                  COALESCE(SUM(e.amount_cents), 0) AS incomeCents, SUM(e.visits) AS reportedVisits,
                  tc.kind AS taxKind, tc.retains_vat AS retainsVat
           FROM income_sources s
           LEFT JOIN income_entries e ON e.source_id = s.id AND e.period = ?1 AND e.voided_at IS NULL
           LEFT JOIN tax_customers tc ON tc.source_id = s.id AND tc.active = 1
           WHERE s.kind = 'platform' GROUP BY s.id`,
        ).bind(month, today),
        // Fitune visits imported before the payment option was kept: re-import to fill them.
        db.prepare(`SELECT COUNT(*) AS n FROM client_visits WHERE source = 'fitune' AND payment IS NULL AND status = 'attended' AND substr(class_date, 1, 7) = ?`).bind(month),
        // Check-ins loaded from each platform's portal (0048); the ones nobody in SLOU
        // matched are visits the platform still pays.
        // Visits per platform: on a day with the platform's check-ins loaded, those are
        // the count (SLOU attended visits it did not validate are flagged, not added);
        // on any other day, SLOU's attended visits.
        db.prepare(
          `WITH k AS (SELECT platform, check_date AS d, COUNT(*) AS n FROM platform_checkins WHERE substr(check_date, 1, 7) = ?1 GROUP BY platform, check_date),
                v AS (SELECT platform, class_date AS d, SUM(status = 'attended') AS att, SUM(status = 'attended' AND platform_checkin_at IS NULL) AS unconf
                      FROM client_visits WHERE platform IS NOT NULL AND substr(class_date, 1, 7) = ?1 GROUP BY platform, class_date)
           SELECT platform, SUM(visits) AS visits, SUM(unconf) AS unconfirmed FROM (
             SELECT v.platform, COALESCE(k.n, v.att) AS visits, CASE WHEN k.n IS NULL THEN 0 ELSE v.unconf END AS unconf
             FROM v LEFT JOIN k ON k.platform = v.platform AND k.d = v.d
             UNION ALL
             SELECT k.platform, k.n, 0 FROM k WHERE NOT EXISTS (SELECT 1 FROM v WHERE v.platform = k.platform AND v.d = k.d))
           GROUP BY platform`,
        ).bind(month),
        db.prepare(
          `SELECT k.platform, COUNT(*) AS checkins, SUM(k.visit_id IS NULL) AS unmatched,
                  json_group_array(CASE WHEN k.visit_id IS NULL THEN json_object('date', k.check_date, 'name', k.name) END) AS loose
           FROM platform_checkins k WHERE substr(k.check_date, 1, 7) = ? GROUP BY k.platform`,
        ).bind(month),
      ]),
      platformIncome(db, month, month),
    ]);
    type V = { platform: string; visits: number; noShows: number; clients: number };
    type P = { platform: string; id: string; name: string; visits: number };
    type I = { id: string; name: string; visitRateCents: number | null; visitNetCents: number | null; classRateCents: number | null; incomeCents: number; reportedVisits: number | null; taxKind: InvoiceKind | null; retainsVat: number | null };
    type K = { platform: string; checkins: number; unmatched: number; loose: string };
    const byName = new Map((income.results as I[]).map((s) => [s.name.toLowerCase().replace(/\s+/g, ""), s]));
    const piBySource = new Map(pi.rows.filter((r) => r.month === month).map((r) => [r.sourceId, r]));
    const keys = new Set([...Object.keys(PLATFORM_NAMES).filter((k) => byName.has(k)), ...(visits.results as V[]).map((v) => v.platform), ...(checks.results as K[]).map((k) => k.platform)]);
    const platforms = [...keys].filter((k) => k !== "courtesy").map((key) => {
      const v = (visits.results as V[]).find((x) => x.platform === key);
      const src = byName.get(key);
      const piRow = src ? piBySource.get(src.id) : undefined;
      const k = (checks.results as K[]).find((x) => x.platform === key);
      const loose = k ? (JSON.parse(k.loose) as ({ date: string; name: string | null } | null)[]).filter((x) => x != null) : [];
      const n = (counted.results as { platform: string; visits: number; unconfirmed: number }[]).find((x) => x.platform === key);
      const count = n?.visits ?? 0;
      const paidVisitsCount = piRow?.visits ?? count;
      const classesCount = piRow?.classes ?? 0;
      const perClass = src?.classRateCents != null;
      const rates = ratesFor(src?.taxKind ?? "general", !!src?.retainsVat);
      const collectedCents = piRow?.collectedCents ?? src?.incomeCents ?? 0;
      const openInvoiceCents = piRow?.openInvoiceCents ?? 0;
      let expectedCents: number | null = null;
      if (perClass && src?.classRateCents) {
        expectedCents = classesCount > 0 ? invoiceMath(classesCount * src.classRateCents, rates).total : 0;
      } else if (src?.visitNetCents) {
        expectedCents = src.visitNetCents * paidVisitsCount;
      } else if (src?.visitRateCents) {
        expectedCents = paidVisitsCount > 0 ? invoiceMath(splitWithVat(src.visitRateCents * paidVisitsCount, rates.vat).subtotal, rates).total : 0;
      } else if (openInvoiceCents > 0) {
        expectedCents = openInvoiceCents;
      }
      const unitCount = perClass ? classesCount : count;
      return {
        checkins: k?.checkins ?? null, unmatched: loose, unconfirmed: n?.unconfirmed ?? 0,
        key, name: PLATFORM_NAMES[key] ?? key, sourceId: src?.id ?? null,
        perClass, classes: classesCount, classRateCents: src?.classRateCents ?? null,
        visits: count, paidVisits: paidVisitsCount, noShows: v?.noShows ?? 0, clients: v?.clients ?? 0,
        incomeCents: src?.incomeCents ?? 0, collectedCents, openInvoiceCents, reportedVisits: src?.reportedVisits ?? null,
        visitRateCents: src?.visitRateCents ?? null, visitNetCents: src?.visitNetCents ?? null,
        expectedCents,
        perVisitCents: unitCount && collectedCents ? Math.round(collectedCents / unitCount) : null,
        people: (people.results as P[]).filter((p) => p.platform === key).map(({ id, name, visits: n }) => ({ id, name: name || "Clienta", visits: n })),
      };
    }).sort((a, b) => (b.expectedCents ?? 0) - (a.expectedCents ?? 0) || (b.visits + b.classes) - (a.visits + a.classes));
    return c.json({ month, platforms, withoutPayment: (unknown.results[0] as { n: number }).n, sync: await syncStatus(db) });
  });
}
