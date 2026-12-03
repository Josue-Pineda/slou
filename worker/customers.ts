import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { now, randomToken, USER_COLUMNS, customerById, IS_CLIENT, type UserRow } from "./db";
import { cleanName, normalizeEmail, normalizePhone } from "./validate";
import { CUSTOMER_SQL, type CustomerRow } from "./dashboard";
import { STAMPS_PER_REWARD } from "./rules";
import { localToday, offsetHours, tz } from "./util";
import { USED_SQL } from "./bookings";
import { capReached } from "./platform-cap";

const daysBefore = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

// Reception registers and edits customers at the counter; deleting a customer
// and bulk imports are admin-only. Every change lands in customer_changes.

interface CustomerInput { firstName: string; lastName: string; phone: string; email: string; marketingOptIn: boolean }

function parseCustomer(body: Record<string, unknown>): CustomerInput | { error: string } {
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const phone = normalizePhone(body.phone);
  const email = normalizeEmail(body.email);
  if (!firstName || !lastName) return { error: "invalid_name" };
  if (!phone) return { error: "invalid_phone" };
  if (!email) return { error: "invalid_email" };
  return { firstName, lastName, phone, email, marketingOptIn: body.marketingOptIn === true };
}

// Another live customer already holding this phone or email, if any.
async function takenBy(env: Env, phone: string, email: string, exceptId = "") {
  const row = await env.DB.prepare(
    `SELECT phone = ? AS samePhone FROM users
     WHERE phone IS NOT NULL AND deleted_at IS NULL AND id <> ? AND (phone = ? OR email = ?) LIMIT 1`,
  )
    .bind(phone, exceptId, phone, email)
    .first<{ samePhone: number }>();
  return row ? (row.samePhone ? "phone_taken" : "email_taken") : null;
}

const isUniqueViolation = (e: unknown) => /UNIQUE constraint failed/i.test(String(e));

const logChange = (env: Env, userId: string, staffId: string, action: string, changes: unknown) =>
  env.DB.prepare("INSERT INTO customer_changes (id, user_id, staff_id, action, changes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), userId, staffId, action, changes === null ? null : JSON.stringify(changes), now());

export const MAX_IMPORT_ROWS = 1000;

export function registerCustomerRoutes(app: Hono<AppEnv>) {
  // Reception's view of the list: contact data and card, nothing about marketing.
  app.get("/staff/customers", requireRole("staff"), async (c) => {
    const q = (c.req.query("q") ?? "").trim().toLowerCase().replace(/[%_]/g, "");
    const digits = q.replace(/\D/g, "");
    const { results } = await c.env.DB.prepare(CUSTOMER_SQL("all", tz(c.env)))
      .bind(q, `%${q}%`, `%${q}%`, digits.length >= 4 ? `%${digits}%` : "-")
      .all<CustomerRow>();
    return c.json({
      customers: results.map((r) => ({
        id: r.id, publicId: r.public_id, rewardsAvailable: Math.floor(r.balance / STAMPS_PER_REWARD), firstName: r.first_name, lastName: r.last_name, name: [r.first_name, r.last_name].filter(Boolean).join(" "),
        email: r.email, phone: r.phone, createdAt: r.created_at, marketingOptIn: r.marketing_opt_in === 1,
        balance: r.balance, smoothies: r.smoothies, lastVisit: r.last_visit,
      })),
    });
  });

  app.post("/staff/customers", requireRole("staff"), async (c) => {
    const input = parseCustomer(await c.req.json());
    if ("error" in input) return c.json(input, 400);
    const taken = await takenBy(c.env, input.phone, input.email);
    if (taken) return c.json({ error: taken }, 409);
    const staff = c.get("user");
    const id = crypto.randomUUID();
    // privacy_accepted_at stays NULL: she did not accept the notice herself on the form.
    const [inserted] = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users (id, public_id, phone, email, first_name, last_name, marketing_opt_in, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING RETURNING ${USER_COLUMNS}`,
      ).bind(id, randomToken(16), input.phone, input.email, input.firstName, input.lastName, input.marketingOptIn ? 1 : 0, staff.id, now()),
      c.env.DB.prepare(
        `INSERT INTO customer_changes (id, user_id, staff_id, action, created_at)
         SELECT ?, ?, ?, 'create', ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
      ).bind(crypto.randomUUID(), id, staff.id, now(), id),
    ]);
    const row = (inserted.results as UserRow[])[0];
    if (!row) return c.json({ error: "phone_taken" }, 409); // lost a race with another sign-up
    return c.json({ customer: { id: row.id, publicId: row.public_id } });
  });

  app.patch("/staff/customers/:id", requireRole("staff"), async (c) => {
    const current = await c.env.DB.prepare(
      `SELECT id, first_name, last_name, phone, email, marketing_opt_in FROM users
       WHERE id = ? AND ${IS_CLIENT()} AND deleted_at IS NULL`,
    )
      .bind(c.req.param("id"))
      .first<{ id: string; first_name: string; last_name: string; phone: string | null; email: string; marketing_opt_in: number }>();
    if (!current) return c.json({ error: "member_not_found" }, 404);
    const input = parseCustomer(await c.req.json());
    if ("error" in input) return c.json(input, 400);

    const before = { firstName: current.first_name, lastName: current.last_name, phone: current.phone, email: current.email, marketingOptIn: current.marketing_opt_in === 1 };
    const changes = Object.fromEntries(
      (Object.keys(before) as (keyof CustomerInput)[]).filter((k) => before[k] !== input[k]).map((k) => [k, [before[k], input[k]]]),
    );
    if (Object.keys(changes).length === 0) return c.json({ ok: true, changed: 0 });
    const taken = await takenBy(c.env, input.phone, input.email, current.id);
    if (taken) return c.json({ error: taken }, 409);
    try {
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE users SET first_name = ?, last_name = ?, phone = ?, email = ?, marketing_opt_in = ? WHERE id = ?")
          .bind(input.firstName, input.lastName, input.phone, input.email, input.marketingOptIn ? 1 : 0, current.id),
        logChange(c.env, current.id, c.get("user").id, "update", changes),
      ]);
    } catch (e) {
      if (isUniqueViolation(e)) return c.json({ error: "phone_taken" }, 409);
      throw e;
    }
    return c.json({ ok: true, changed: Object.keys(changes).length });
  });

  app.get("/staff/customers/:id/changes", requireRole("staff"), async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT ch.action, ch.changes, ch.created_at AS createdAt, COALESCE(s.first_name, s.email) AS staffName
       FROM customer_changes ch JOIN users s ON s.id = ch.staff_id
       WHERE ch.user_id = ? ORDER BY ch.created_at DESC LIMIT 50`,
    )
      .bind(c.req.param("id"))
      .all<{ action: string; changes: string | null; createdAt: string; staffName: string }>();
    return c.json({ changes: results.map((r) => ({ ...r, changes: r.changes ? JSON.parse(r.changes) : null })) });
  });

  // Her single profile: packages with the classes left, attendance, counter
  // purchases and the messages sent. Every query uses an index on her id.
  app.get("/staff/customers/:id/profile", requireRole("staff"), async (c) => {
    const id = c.req.param("id");
    const today = localToday(c.env);
    const db = c.env.DB;
    const [packs, visits, totals, sales, spent, messages, upcoming, health] = await db.batch([
      db.prepare(
        `SELECT p.id, p.name, p.credits_total AS credits, p.purchased_on AS purchasedOn, p.expires_on AS expiresOn,
                ${USED_SQL()} AS used
         FROM client_packages p WHERE p.user_id = ? ORDER BY COALESCE(p.purchased_on, p.created_at) DESC LIMIT 20`,
      ).bind(id),
      db.prepare(
        `SELECT v.class_date AS date, v.class_time AS time, v.class_name AS className, v.status, v.platform, p.name AS packageName
         FROM client_visits v LEFT JOIN client_packages p ON p.id = v.package_id
         WHERE v.user_id = ? ORDER BY v.class_date DESC, v.class_time DESC LIMIT 30`,
      ).bind(id),
      db.prepare(
        `SELECT SUM(status = 'attended') AS attended, SUM(status = 'attended' AND class_date >= ?2) AS last30,
                SUM(status = 'no_show') AS noShow, SUM(status = 'cancelled') AS cancelled,
                MIN(CASE WHEN status = 'attended' THEN class_date END) AS firstClass,
                MAX(CASE WHEN status = 'attended' THEN class_date END) AS lastClass,
                -- Her next class: a booking (app or brought from Fitune), else Fitune's contact report.
                COALESCE((SELECT MIN(b.class_date || ' ' || b.class_time) FROM bookings b WHERE b.user_id = ?1 AND b.status = 'booked' AND b.class_date || ' ' || b.class_time > ?4),
                         MIN(CASE WHEN status = 'booked' AND class_date || ' ' || COALESCE(class_time, '23:59') > ?4 THEN class_date || ' ' || COALESCE(class_time, '') END)) AS nextBooking
         FROM client_visits WHERE user_id = ?1`,
      ).bind(id, daysBefore(today, 30), today, new Date(Date.now() + offsetHours(c.env) * 3_600_000).toISOString().slice(0, 16).replace("T", " ")),
      db.prepare(
        `SELECT s.id, s.created_at AS createdAt, s.total_cents AS totalCents, s.payment_method AS method,
                GROUP_CONCAT(CASE WHEN i.qty > 1 THEN i.qty || ' × ' || i.name ELSE i.name END, ', ') AS items
         FROM sales s JOIN sale_items i ON i.sale_id = s.id
         WHERE s.customer_id = ? AND s.voided_at IS NULL GROUP BY s.id ORDER BY s.created_at DESC LIMIT 20`,
      ).bind(id),
      db.prepare("SELECT COALESCE(SUM(total_cents), 0) AS cents, COUNT(*) AS n FROM sales WHERE customer_id = ? AND voided_at IS NULL").bind(id),
      db.prepare(
        `SELECT m.created_at AS createdAt, m.trigger_key AS triggerKey, m.status, m.body, COALESCE(s.first_name, s.email) AS staffName
         FROM message_log m LEFT JOIN users s ON s.id = m.sent_by
         WHERE m.user_id = ? AND m.voided_at IS NULL ORDER BY m.created_at DESC LIMIT 20`,
      ).bind(id),
      db.prepare(
        `SELECT b.id, b.class_date AS date, b.class_time AS time, b.bed, b.via, b.status FROM bookings b
         WHERE b.user_id = ? AND b.class_date >= ? AND b.status IN ('booked', 'waitlist') ORDER BY b.class_date, b.class_time LIMIT 20`,
      ).bind(id, today),
      db.prepare(
        `SELECT waiver_accepted_at AS waiverAt, health_notes AS healthNotes, first_name AS firstName, last_name AS lastName,
                phone, email, marketing_opt_in AS marketingOptIn FROM users WHERE id = ?`,
      ).bind(id),
    ]);
    const t = (totals.results[0] ?? {}) as Record<string, number | string | null>;
    const s = (spent.results[0] ?? {}) as { cents?: number; n?: number };
    // Platforms where she already used every paid visit of this month (TotalPass: 12).
    const platformCap = (await capReached(db, today.slice(0, 7), id)).map((r) => ({ platform: r.platformName, visits: r.visits, cap: r.cap }));
    return c.json({
      platformCap,
      packages: (packs.results as { credits: number | null; used: number; expiresOn: string | null }[]).map((p) => ({
        ...p,
        left: p.credits == null ? null : Math.max(p.credits - p.used, 0),
        state: p.expiresOn && p.expiresOn < today ? "expired" : p.credits != null && p.used >= p.credits ? "used" : "active",
      })),
      visits: visits.results,
      totals: {
        attended: Number(t.attended ?? 0), last30: Number(t.last30 ?? 0), noShow: Number(t.noShow ?? 0), cancelled: Number(t.cancelled ?? 0),
        firstClass: t.firstClass ?? null, lastClass: t.lastClass ?? null, nextBooking: t.nextBooking ?? null,
        spentCents: s.cents ?? 0, sales: s.n ?? 0,
      },
      sales: sales.results,
      messages: messages.results,
      bookings: upcoming.results,
      // Her contact data too, so the app can edit it with PATCH /staff/customers/:id.
      ...((health.results[0] ?? {}) as { waiverAt?: string | null; healthNotes?: string | null }),
    });
  });

  // Same as a customer deleting her own card: personal data goes, the ledger
  // and the sales stay (anonymous) so past days and reports still add up.
  app.delete("/admin/customers/:id", requireRole("admin"), async (c) => {
    const member = await customerById(c.env, c.req.param("id"));
    if (!member) return c.json({ error: "member_not_found" }, 404);
    await c.env.DB.batch([
      logChange(c.env, member.id, c.get("user").id, "delete", { name: [`${member.first_name ?? ""} ${member.last_name ?? ""}`.trim(), null] }),
      c.env.DB.prepare(
        `UPDATE users SET email = '', first_name = NULL, last_name = NULL, phone = NULL, photo_url = NULL,
           google_sub = NULL, apple_sub = NULL, email_verified_at = NULL, marketing_opt_in = 0, birthday = NULL, favorite_product_id = NULL, referral_source = NULL, weekly_goal = NULL, notify_nudges = 0, public_id = ?, deleted_at = ? WHERE id = ?`,
      ).bind(randomToken(16), now(), member.id),
      c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(member.id),
      c.env.DB.prepare("DELETE FROM device_tokens WHERE user_id = ?").bind(member.id),
    ]);
    return c.json({ ok: true });
  });

  // Bulk import from a CSV the browser already split into rows. `commit: false`
  // only validates and reports what would happen; nothing is written until the
  // admin confirms. Rows that are invalid or would duplicate a card are skipped.
  app.post("/admin/customers/import", requireRole("admin"), async (c) => {
    const body = await c.req.json<{ rows?: Record<string, unknown>[]; commit?: boolean }>();
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (rows.length === 0) return c.json({ error: "empty_import" }, 400);
    if (rows.length > MAX_IMPORT_ROWS) return c.json({ error: "import_too_large" }, 400);

    type Result = { line: number; name: string; status: "ok" | "duplicate" | "invalid"; reason?: string };
    const results: Result[] = [];
    const valid: (CustomerInput & { line: number })[] = [];
    const seenPhones = new Set<string>(), seenEmails = new Set<string>();
    rows.forEach((raw, i) => {
      const line = Number(raw.line) || i + 2;
      const name = [raw.firstName, raw.lastName].filter((v) => typeof v === "string" && v).join(" ");
      const input = parseCustomer(raw);
      if ("error" in input) return results.push({ line, name, status: "invalid", reason: input.error });
      if (seenPhones.has(input.phone)) return results.push({ line, name, status: "duplicate", reason: "phone_repeated" });
      if (seenEmails.has(input.email)) return results.push({ line, name, status: "duplicate", reason: "email_repeated" });
      seenPhones.add(input.phone);
      seenEmails.add(input.email);
      valid.push({ ...input, line });
    });

    // One query for every phone and email in the file, whatever its size: json_each
    // turns a single JSON parameter into a table (D1 caps bound parameters at 100).
    const { results: existing } = await c.env.DB.prepare(
      `SELECT phone, email FROM users WHERE phone IS NOT NULL AND deleted_at IS NULL
         AND (phone IN (SELECT value FROM json_each(?)) OR email IN (SELECT value FROM json_each(?)))`,
    )
      .bind(JSON.stringify([...seenPhones]), JSON.stringify([...seenEmails]))
      .all<{ phone: string; email: string }>();
    const takenPhones = new Set(existing.map((r) => r.phone)), takenEmails = new Set(existing.map((r) => r.email));
    const toInsert = valid.filter((v) => {
      const reason = takenPhones.has(v.phone) ? "phone_taken" : takenEmails.has(v.email) ? "email_taken" : null;
      results.push({ line: v.line, name: `${v.firstName} ${v.lastName}`, status: reason ? "duplicate" : "ok", ...(reason ? { reason } : {}) });
      return !reason;
    });
    results.sort((a, b) => a.line - b.line);

    let imported = 0;
    if (body.commit === true && toInsert.length > 0) {
      const staffId = c.get("user").id;
      const at = now();
      const payload = JSON.stringify(toInsert.map((v) => ({ id: crypto.randomUUID(), pub: randomToken(16), ...v })));
      // The WHERE true lets SQLite parse ON CONFLICT after INSERT … SELECT.
      const [inserted] = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO users (id, public_id, phone, email, first_name, last_name, marketing_opt_in, created_by, created_at)
           SELECT value ->> 'id', value ->> 'pub', value ->> 'phone', value ->> 'email', value ->> 'firstName', value ->> 'lastName',
                  CASE WHEN value ->> 'marketingOptIn' THEN 1 ELSE 0 END, ?, ?
           FROM json_each(?) WHERE true
           ON CONFLICT DO NOTHING RETURNING id`,
        ).bind(staffId, at, payload),
        c.env.DB.prepare(
          `INSERT INTO customer_changes (id, user_id, staff_id, action, created_at)
           SELECT lower(hex(randomblob(16))), u.id, ?, 'import', ?
           FROM json_each(?) j JOIN users u ON u.id = j.value ->> 'id'`,
        ).bind(staffId, at, payload),
      ]);
      imported = inserted.results.length;
    }
    return c.json({
      committed: body.commit === true,
      imported,
      summary: {
        ok: toInsert.length,
        duplicate: results.filter((r) => r.status === "duplicate").length,
        invalid: results.filter((r) => r.status === "invalid").length,
      },
      rows: results,
    });
  });
}
