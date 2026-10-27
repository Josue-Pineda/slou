import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isMonth } from "./finance";
import { invoiceMath, ratesFor, type InvoiceKind } from "./tax";
import { isDate, localToday } from "./util";

// Finanzas → Facturas (invoices the studio issued, with their taxes) and
// Finanzas → Plataformas (visits per platform against what each one paid).

type Ctx = Context<AppEnv>;
const bad = (c: Ctx, error: string, status: 400 | 404 = 400) => c.json({ error }, status);
const monthOf = (c: Ctx) => { const m = c.req.query("month"); return isMonth(m) ? m : localToday(c.env).slice(0, 7); };
const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z\d]{3}$/;

// The platforms a visit can come through, and the income source each one pays into.
const PLATFORM_NAMES: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", classpass: "ClassPass", koltin: "Koltin" };

export function registerInvoiceRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");

  app.get("/admin/invoices", admin, async (c) => {
    const month = monthOf(c);
    const { results } = await c.env.DB.prepare(
      `SELECT i.id, i.issued_on AS issuedOn, i.period, i.customer, i.rfc, i.kind, i.source_id AS sourceId, s.name AS source, i.concept,
              i.subtotal_cents AS subtotalCents, i.vat_ppm AS vatPpm, i.isr_ret_ppm AS isrRetPpm, i.vat_ret_ppm AS vatRetPpm,
              i.uuid, i.paid_on AS paidOn, i.note, i.voided_at AS voidedAt
       FROM invoices i LEFT JOIN income_sources s ON s.id = i.source_id
       WHERE i.period = ? ORDER BY i.issued_on, i.created_at`,
    ).bind(month).all();
    return c.json({ month, invoices: results });
  });

  app.post("/admin/invoices", admin, async (c) => {
    const b = await c.req.json<{ issuedOn?: string; period?: string; customer?: string; rfc?: string | null; kind?: InvoiceKind; sourceId?: string | null;
      concept?: string; subtotalCents?: number; retainsVat?: boolean; uuid?: string | null; paidOn?: string | null; note?: string }>();
    if (!isDate(b.issuedOn)) return bad(c, "invalid_date");
    if (!isMonth(b.period)) return bad(c, "invalid_period");
    const customer = (b.customer ?? "").trim().slice(0, 120);
    if (!customer) return bad(c, "invalid_name");
    const rfc = (b.rfc ?? "").trim().toUpperCase() || null;
    if (rfc && !RFC.test(rfc)) return bad(c, "invalid_rfc");
    if (b.kind !== "moral" && b.kind !== "general") return bad(c, "invalid_kind");
    if (!Number.isInteger(b.subtotalCents) || b.subtotalCents! <= 0 || b.subtotalCents! > 100_000_000) return bad(c, "invalid_amount");
    if (b.paidOn && !isDate(b.paidOn)) return bad(c, "invalid_date");
    if (b.sourceId && !(await c.env.DB.prepare("SELECT 1 FROM income_sources WHERE id = ?").bind(b.sourceId).first())) return bad(c, "source_not_found", 404);
    const id = crypto.randomUUID();
    const rates = ratesFor(b.kind, b.retainsVat !== false);
    await c.env.DB.prepare(
      `INSERT INTO invoices (id, issued_on, period, customer, rfc, kind, source_id, concept, subtotal_cents, vat_ppm, isr_ret_ppm, vat_ret_ppm, uuid, paid_on, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, b.issuedOn, b.period, customer, rfc, b.kind, b.sourceId || null, (b.concept ?? "").trim().slice(0, 200) || null, b.subtotalCents,
      rates.vat, rates.isrRet, rates.vatRet,
      (b.uuid ?? "").trim().toUpperCase().slice(0, 36) || null, b.paidOn || null, (b.note ?? "").trim().slice(0, 200) || null, c.get("user").id, now()).run();
    return c.json({ id, ...invoiceMath(b.subtotalCents!, rates) });
  });

  // Paid, or its folio fiscal once stamped.
  app.patch("/admin/invoices/:id", admin, async (c) => {
    const b = await c.req.json<{ paidOn?: string | null; uuid?: string | null }>();
    if (b.paidOn && !isDate(b.paidOn)) return bad(c, "invalid_date");
    const res = await c.env.DB.prepare(
      `UPDATE invoices SET paid_on = CASE WHEN ?1 THEN ?2 ELSE paid_on END, uuid = CASE WHEN ?3 THEN ?4 ELSE uuid END WHERE id = ?5 AND voided_at IS NULL`,
    ).bind(b.paidOn !== undefined ? 1 : 0, b.paidOn || null, b.uuid !== undefined ? 1 : 0, (b.uuid ?? "").trim().toUpperCase().slice(0, 36) || null, c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  app.post("/admin/invoices/:id/void", admin, async (c) => {
    const res = await c.env.DB.prepare("UPDATE invoices SET voided_at = ? WHERE id = ? AND voided_at IS NULL").bind(now(), c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });
  app.post("/admin/invoices/:id/restore", admin, async (c) => {
    const res = await c.env.DB.prepare("UPDATE invoices SET voided_at = NULL WHERE id = ?").bind(c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : bad(c, "not_found", 404);
  });

  // Platform check: classes taken through each platform in the month (from the
  // Fitune import and from bookings in the app), who took them, and what the
  // platform paid, so a short payment shows up.
  app.get("/admin/finance/platforms", admin, async (c) => {
    const month = monthOf(c);
    const db = c.env.DB;
    const [visits, people, income, unknown] = await db.batch([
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
        `SELECT s.id, s.name, s.visit_rate_cents AS visitRateCents, COALESCE(SUM(e.amount_cents), 0) AS incomeCents, SUM(e.visits) AS reportedVisits
         FROM income_sources s LEFT JOIN income_entries e ON e.source_id = s.id AND e.period = ? AND e.voided_at IS NULL
         WHERE s.kind = 'platform' GROUP BY s.id`,
      ).bind(month),
      // Fitune visits imported before the payment option was kept: re-import to fill them.
      db.prepare(`SELECT COUNT(*) AS n FROM client_visits WHERE source = 'fitune' AND payment IS NULL AND status = 'attended' AND substr(class_date, 1, 7) = ?`).bind(month),
    ]);
    type V = { platform: string; visits: number; noShows: number; clients: number };
    type P = { platform: string; id: string; name: string; visits: number };
    type I = { id: string; name: string; visitRateCents: number | null; incomeCents: number; reportedVisits: number | null };
    const byName = new Map((income.results as I[]).map((s) => [s.name.toLowerCase().replace(/\s+/g, ""), s]));
    const keys = new Set([...Object.keys(PLATFORM_NAMES).filter((k) => byName.has(k)), ...(visits.results as V[]).map((v) => v.platform)]);
    const platforms = [...keys].filter((k) => k !== "courtesy").map((key) => {
      const v = (visits.results as V[]).find((x) => x.platform === key);
      const src = byName.get(key);
      const count = v?.visits ?? 0;
      return {
        key, name: PLATFORM_NAMES[key] ?? key, sourceId: src?.id ?? null,
        visits: count, noShows: v?.noShows ?? 0, clients: v?.clients ?? 0,
        incomeCents: src?.incomeCents ?? 0, reportedVisits: src?.reportedVisits ?? null,
        visitRateCents: src?.visitRateCents ?? null,
        expectedCents: src?.visitRateCents ? src.visitRateCents * count : null,
        perVisitCents: count && src?.incomeCents ? Math.round(src.incomeCents / count) : null,
        people: (people.results as P[]).filter((p) => p.platform === key).map(({ id, name, visits: n }) => ({ id, name: name || "Clienta", visits: n })),
      };
    }).sort((a, b) => b.visits - a.visits);
    return c.json({ month, platforms, withoutPayment: (unknown.results[0] as { n: number }).n });
  });
}
