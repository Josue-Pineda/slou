import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { now, randomToken, USER_COLUMNS, customerById, type UserRow } from "./db";
import { cleanName, normalizeEmail, normalizePhone } from "./validate";
import { CUSTOMER_SQL, type CustomerRow } from "./dashboard";
import { STAMPS_PER_REWARD } from "./rules";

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
    const { results } = await c.env.DB.prepare(CUSTOMER_SQL("all"))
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
       WHERE id = ? AND phone IS NOT NULL AND deleted_at IS NULL`,
    )
      .bind(c.req.param("id"))
      .first<{ id: string; first_name: string; last_name: string; phone: string; email: string; marketing_opt_in: number }>();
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

  // Same as a customer deleting her own card: personal data goes, the ledger
  // and the sales stay (anonymous) so past days and reports still add up.
  app.delete("/admin/customers/:id", requireRole("admin"), async (c) => {
    const member = await customerById(c.env, c.req.param("id"));
    if (!member) return c.json({ error: "member_not_found" }, 404);
    await c.env.DB.batch([
      logChange(c.env, member.id, c.get("user").id, "delete", { name: [`${member.first_name ?? ""} ${member.last_name ?? ""}`.trim(), null] }),
      c.env.DB.prepare(
        `UPDATE users SET email = '', first_name = NULL, last_name = NULL, phone = NULL, photo_url = NULL,
           google_sub = NULL, marketing_opt_in = 0, birthday = NULL, favorite_product_id = NULL, referral_source = NULL, public_id = ?, deleted_at = ? WHERE id = ?`,
      ).bind(randomToken(16), now(), member.id),
      c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(member.id),
      c.env.DB.prepare("UPDATE recovery_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now(), member.id),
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
