import type { Context, Hono } from "hono";
import type { AppEnv, Env, SessionUser } from "./env";
import { requireRole } from "./auth";
import { now, randomToken, sha256 } from "./db";
import { syncFituneBookings, type FituneBooking } from "./bookings";
import { localToday, normalizeTime } from "./util";
import { normalizeEmail, normalizePhone } from "./validate";
import { apiEnabled, render, sendTemplate, verifyWhatsAppSignature, waLink, type TemplateRow } from "./whatsapp";

type Ctx = Context<AppEnv>;
const bad = (c: Ctx, error: string, status: 400 | 404 | 409 = 400) => c.json({ error }, status);
const MAX_ROWS = 1000;

// ---------- follow-up journeys ----------
// "SLOU First Time": 2 classes, valid 2 weeks from purchase (Fitune's own setting).
// After the 1st class: remind her the 2nd one and when it expires.
// After the 2nd class: ask how it went and what she is looking for.
// A first import brings months of history; only recent classes get a message.
const RECENT_DAYS = 21;

interface FollowUp {
  userId: string; firstName: string | null; lastName: string | null; phone: string | null;
  packageId: string; packageName: string; step: 1 | 2; triggerKey: string; templateKey: string;
  firstClass: string; secondClass: string | null; lastClassName: string | null; expiresOn: string; expiresApprox: boolean;
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// A First Time package (alias p) whose owner came back on her own: a class paid
// another way on or after her first First Time class, or another package bought
// after it. Shared by the follow-up queue and the home cards.
export const RETURNED_SQL = `(EXISTS (SELECT 1 FROM client_visits w WHERE w.user_id = p.user_id AND w.status = 'attended'
     AND COALESCE(w.package_id, '') <> p.id
     AND w.class_date >= (SELECT MIN(f.class_date) FROM client_visits f WHERE f.package_id = p.id AND f.status = 'attended'))
  OR EXISTS (SELECT 1 FROM client_packages q WHERE q.user_id = p.user_id AND q.id <> p.id AND COALESCE(json_extract(q.booking_rules, '$.firstPurchaseOnly'),0) <> 1
     AND COALESCE(q.purchased_on, '9999') >= COALESCE(p.purchased_on, '')))`;

// The single definition of "who needs a follow-up now", shared by the queue
// screen and the home alert so they never disagree.
export async function followUps(env: Env): Promise<FollowUp[]> {
  const today = localToday(env);
  const { results } = await env.DB.prepare(
    `SELECT u.id AS userId, u.first_name AS firstName, u.last_name AS lastName, u.phone,
            u.marketing_opt_in AS optIn, p.id AS packageId, p.name AS packageName, p.purchased_on AS purchasedOn, p.expires_on AS expiresOn, p.credits_total AS credits, COALESCE(pr.package_days, 14) AS duration,
            COUNT(v.id) AS attended, MIN(v.class_date) AS firstClass, MAX(v.class_date) AS lastClass,
            (SELECT v2.class_date FROM client_visits v2 WHERE v2.package_id = p.id AND v2.status = 'attended'
               ORDER BY v2.class_date, v2.class_time LIMIT 1 OFFSET 1) AS secondClass,
            (SELECT v3.class_name FROM client_visits v3 WHERE v3.package_id = p.id AND v3.status = 'attended'
               ORDER BY v3.class_date DESC, v3.class_time DESC LIMIT 1) AS lastClassName,
            ${RETURNED_SQL} AS returned
     FROM client_packages p LEFT JOIN products pr ON pr.id = p.product_id
     JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
     JOIN client_visits v ON v.package_id = p.id AND v.status = 'attended' AND v.class_date <= ?1
     WHERE json_extract(p.booking_rules, '$.firstPurchaseOnly') = 1
     GROUP BY p.id
     HAVING MAX(v.class_date) >= ?2`,
  ).bind(today, addDays(today, -RECENT_DAYS)).all<{
    userId: string; firstName: string | null; lastName: string | null; phone: string | null; packageId: string; packageName: string;
    optIn: number; credits: number | null; duration: number; purchasedOn: string | null; expiresOn: string | null; attended: number; firstClass: string; lastClass: string; secondClass: string | null; lastClassName: string | null; returned: number;
  }>();
  if (!results.length) return [];
  const { results: done } = await env.DB.prepare(
    `SELECT trigger_key AS k FROM message_log WHERE voided_at IS NULL AND trigger_key IN (SELECT value FROM json_each(?))`,
  ).bind(JSON.stringify(results.flatMap((r) => [`first_time:1:${r.packageId}`, `first_time:2:${r.packageId}`]))).all<{ k: string }>();
  const sent = new Set(done.map((d) => d.k));

  const out: FollowUp[] = [];
  for (const r of results) {
    // She already came back with something else (a membership, another pack, a platform): no follow-up.
    if (r.returned) continue;
    const expiresOn = r.expiresOn ?? addDays(r.purchasedOn ?? r.firstClass, r.duration);
    const base = { userId: r.userId, firstName: r.firstName, lastName: r.lastName, phone: r.phone, packageId: r.packageId, packageName: r.packageName,
      firstClass: r.firstClass, secondClass: r.secondClass, lastClassName: r.lastClassName, expiresOn, expiresApprox: !r.expiresOn && !r.purchasedOn };
    // The 2nd-class message replaces the 1st if both are pending: she already used the package.
    if (r.credits != null && r.attended >= r.credits) {
      if (!r.optIn) continue;
      const k = `first_time:2:${r.packageId}`;
      if (!sent.has(k)) out.push({ ...base, step: 2, triggerKey: k, templateKey: "first_time_after_2" });
    } else if (expiresOn >= today) {
      const k = `first_time:1:${r.packageId}`;
      if (!sent.has(k) && !sent.has(`first_time:2:${r.packageId}`)) out.push({ ...base, step: 1, triggerKey: k, templateKey: "first_time_after_1" });
    }
  }
  return out.sort((a, b) => a.step - b.step || (b.secondClass ?? b.firstClass).localeCompare(a.secondClass ?? a.firstClass));
}

const longDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function varsFor(f: { firstName: string | null; expiresOn: string; lastClassName: string | null }) {
  return { nombre: (f.firstName ?? "").trim().split(/\s+/)[0] || "", vence: longDate(f.expiresOn), clase: f.lastClassName ?? "", estudio: "SLOU" };
}

async function templates(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT key, name, body, purpose, wa_template_name, wa_params, wa_language, active FROM message_templates ORDER BY key",
  ).all<TemplateRow & { name: string; purpose: string; active: number }>();
  return results;
}

// ---------- Fitune import ----------
// Rows arrive already parsed by the browser (CSV export of two Fitune reports,
// "Membresías y packs" and "Últimas asistencias"); the server matches people,
// packages and classes. Customers are matched by email, then phone, so a
// re-import updates instead of duplicating.

interface PackRow { email: string; name?: string; membership: string; purchasedOn: string; frequency?: string; expiresOn?: string; seq?: string }
interface VisitRow { email: string; name?: string; phone?: string; classDate: string; classTime?: string; className?: string; status: string; payment?: string; seq?: string }

const STATUSES = ["attended", "booked", "cancelled", "no_show"] as const;
const PLATFORMS = /fitpass|total[\s_]*pass|wellhub|gym[\s_]*pass|classpass|koltin|cortes[ií]a|free|gratis/i;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

// The platform behind a Fitune payment option; null for a studio package.
export function platformOf(payment: string | undefined): string | null {
  const p = (payment ?? "").toLowerCase();
  if (/fitpass/.test(p)) return "fitpass";
  if (/total[\s_]*pass/.test(p)) return "totalpass";  // Fitune's integration says "total_pass"
  if (/wellhub|gym[\s_]*pass/.test(p)) return "wellhub";
  if (/classpass/.test(p)) return "classpass";
  if (/koltin/.test(p)) return "koltin";
  if (/cortes[ií]a|free|gratis/.test(p)) return "courtesy";
  return null;
}

// "2 semanas" / "1 mes" / "2 meses" / "10 días" → days.
export function frequencyDays(f: string | undefined): number | null {
  const m = /(\d+)\s*(d[ií]a|semana|mes|año)/i.exec(f ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  return unit.startsWith("sem") ? n * 7 : unit.startsWith("mes") ? n * 30 : unit.startsWith("añ") ? n * 365 : n;
}

const seqOf = (v: unknown) => (typeof v === "string" && /^\d{1,3}$/.test(v) && v !== "1" ? `#${v}` : "");
const splitName = (full: string | undefined) => {
  const parts = (full ?? "").replace(/\[[^\]]*\]/g, "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? null, lastName: parts.slice(1).join(" ") || null };
};

async function importFitune(c: Ctx, kind: "packs" | "attendance" | "contacts", raw: unknown[], commit: boolean) {
  const db = c.env.DB;
  const at = now();
  const staffId = c.get("user").id;
  const issues: string[] = [];

  // People in the file, one per email.
  type Person = { email: string; firstName: string | null; lastName: string | null; phone: string | null; birthday: string | null };
  const people = new Map<string, Person>();
  const packs: (PackRow & { email: string })[] = [];
  const visits: (VisitRow & { email: string })[] = [];
  raw.forEach((r, i) => {
    const row = r as Record<string, unknown>;
    const email = normalizeEmail(row.email);
    if (!email) return void issues.push(`Renglón ${i + 2}: sin correo válido`);
    // Placeholder numbers ("9999999999") are not a phone.
    const phone = ((n) => (n && !/^(\d)\1{9}$/.test(n) ? n : null))(normalizePhone(String(row.phone ?? "")));
    const p = people.get(email) ?? { email, ...splitName(row.name as string), phone: null, birthday: null };
    if (!p.phone && phone) p.phone = phone;
    if (!p.birthday && typeof row.birthday === "string" && /^\d{2}-\d{2}$/.test(row.birthday)) p.birthday = row.birthday;
    people.set(email, p);
    if (kind === "contacts") {
      // Her next booking, so the home screen knows she is coming (no time in this report).
      if (isDay(row.nextBooking)) visits.push({ email, classDate: row.nextBooking, status: "booked" });
    } else if (kind === "packs") {
      if (typeof row.membership !== "string" || !row.membership.trim() || !isDay(row.purchasedOn)) return void issues.push(`Renglón ${i + 2}: falta membresía o fecha de compra`);
      packs.push({ email, membership: row.membership.trim(), purchasedOn: row.purchasedOn, frequency: row.frequency as string, expiresOn: isDay(row.expiresOn) ? row.expiresOn : undefined, seq: seqOf(row.seq) });
    } else {
      const status = STATUSES.find((s) => s === row.status);
      if (!isDay(row.classDate) || !status) return void issues.push(`Renglón ${i + 2}: falta fecha de clase o estado`);
      visits.push({ email, classDate: row.classDate, classTime: normalizeTime(row.classTime) ?? undefined,
        className: (row.className as string) || undefined, status, payment: ((row.payment as string) || "").trim() || undefined, seq: seqOf(row.seq) });
    }
  });

  // Who already exists: by Fitune id (the email), by email, or by phone.
  const emails = [...people.keys()];
  const phones = [...people.values()].map((p) => p.phone).filter(Boolean) as string[];
  const { results: existing } = await db.prepare(
    `SELECT id, email, phone, external_source AS src FROM users WHERE deleted_at IS NULL AND google_sub IS NULL
       AND (email IN (SELECT value FROM json_each(?1)) OR phone IN (SELECT value FROM json_each(?2)))`,
  ).bind(JSON.stringify(emails), JSON.stringify(phones)).all<{ id: string; email: string; phone: string | null; src: string | null }>();
  const byEmail = new Map(existing.map((u) => [u.email.toLowerCase(), u]));
  const byPhone = new Map(existing.filter((u) => u.phone).map((u) => [u.phone!, u]));
  const takenPhones = new Set(byPhone.keys());

  const userOf = new Map<string, string>();
  const newUsers: (Person & { id: string; pub: string })[] = [];
  const updates: { id: string; email: string; phone: string | null; birthday: string | null }[] = [];
  for (const p of people.values()) {
    // By email; by phone only to claim a card made in Slou (two Fitune accounts can share a phone: mother and daughter).
    const byPh = p.phone ? byPhone.get(p.phone) : undefined;
    const found = byEmail.get(p.email) ?? (byPh && byPh.src !== "fitune" ? byPh : undefined);
    if (found) {
      userOf.set(p.email, found.id);
      const phone = !found.phone && p.phone && !takenPhones.has(p.phone) ? p.phone : null;
      if (phone) takenPhones.add(phone);
      if (!found.src || phone || p.birthday) updates.push({ id: found.id, email: p.email, phone, birthday: p.birthday });
    } else {
      const id = crypto.randomUUID();
      userOf.set(p.email, id);
      const phone = p.phone && !takenPhones.has(p.phone) ? p.phone : null;
      if (phone) takenPhones.add(phone);
      newUsers.push({ ...p, phone, id, pub: randomToken(16) });
    }
  }

  // Packages: from the packs report, or inferred from the class's payment option.
  const userIds = [...new Set(userOf.values())];
  const { results: havePacks } = await db.prepare(
    `SELECT id, user_id AS userId, name, purchased_on AS purchasedOn, external_id AS ext FROM client_packages
     WHERE user_id IN (SELECT value FROM json_each(?))`,
  ).bind(JSON.stringify(userIds)).all<{ id: string; userId: string; name: string; purchasedOn: string | null; ext: string | null }>();
  const packList = [...havePacks];
  const newPacks: { id: string; userId: string; ext: string; name: string; purchasedOn: string | null; expiresOn: string | null; credits: number | null }[] = [];
  const refreshed: typeof newPacks = [];
  const { results: linked } = await db.prepare("SELECT a.name, p.package_credits AS credits, p.booking_rules AS rules FROM package_product_aliases a JOIN products p ON p.id = a.product_id").all<{name:string;credits:number|null;rules:string}>();
  const catalog = new Map(linked.map((p) => [p.name.trim().toLowerCase(), p]));
  const credits = (name: string) => { const product = catalog.get(name.trim().toLowerCase()); return product ? product.credits : (Number(/(\d+)\s*clase/i.exec(name)?.[1]) || null); };
  for (const p of packs) {
    const userId = userOf.get(p.email)!;
    const ext = `${p.email}|${p.membership}|${p.purchasedOn}${p.seq ?? ""}`;
    const known = packList.find((x) => x.ext === ext);
    if (known) {
      // Already imported: only its end of cycle may have changed (a renewal, a cancellation).
      if (p.expiresOn) refreshed.push({ id: known.id, userId, ext, name: p.membership, purchasedOn: p.purchasedOn, expiresOn: p.expiresOn, credits: credits(p.membership) });
      continue;
    }
    // A package first inferred from classes gets its real purchase date now.
    const inferred = packList.find((x) => x.userId === userId && x.name === p.membership && x.purchasedOn === null);
    const days = frequencyDays(p.frequency);
    // Fitune's own end of cycle when the report has it; else purchase + frequency.
    const expiresOn = p.expiresOn ?? (days ? addDays(p.purchasedOn, days) : null);
    if (inferred) {
      newPacks.push({ id: inferred.id, userId, ext, name: p.membership, purchasedOn: p.purchasedOn, expiresOn, credits: credits(p.membership) });
      inferred.purchasedOn = p.purchasedOn;
      inferred.ext = ext;
      continue;
    }
    const row = { id: crypto.randomUUID(), userId, ext, name: p.membership, purchasedOn: p.purchasedOn, expiresOn, credits: credits(p.membership) };
    newPacks.push(row);
    packList.push({ id: row.id, userId, name: row.name, purchasedOn: row.purchasedOn, ext });
  }
  const newVisits: { id: string; userId: string; packageId: string | null; ext: string; date: string; time: string | null; className: string | null; status: string; payment: string | null; platform: string | null }[] = [];
  // Classes from today on are bookings, not visits: they get a bed in the app so
  // reception sees them and nobody else is booked into the same spot.
  const today = localToday(c.env);
  const bookings: FituneBooking[] = [];
  for (const v of visits) {
    const userId = userOf.get(v.email)!;
    let packageId: string | null = null;
    if (v.payment) {
      // The latest purchase of that package on or before the class.
      const match = packList.filter((x) => x.userId === userId && x.name === v.payment && (!x.purchasedOn || x.purchasedOn <= v.classDate))
        .sort((a, b) => (b.purchasedOn ?? "").localeCompare(a.purchasedOn ?? ""))[0];
      if (match) packageId = match.id;
      // Any studio package or membership ("SLOU Membership", "8 Clases"…); platforms are not packages.
      else if (!PLATFORMS.test(v.payment)) {
        const row = { id: crypto.randomUUID(), userId, ext: `${v.email}|${v.payment}|inferred`, name: v.payment, purchasedOn: null, expiresOn: null, credits: credits(v.payment) };
        newPacks.push(row);
        packList.push({ id: row.id, userId, name: row.name, purchasedOn: null, ext: row.ext });
        packageId = row.id;
      }
    }
    const ext = `${v.email}|${v.classDate}T${v.classTime ?? ""}${v.seq ?? ""}`;
    const platform = platformOf(v.payment);
    if (kind === "attendance" && v.classDate >= today && v.classTime && !v.seq && (v.status === "booked" || v.status === "cancelled")) {
      bookings.push({ ext, userId, className: v.className, date: v.classDate, time: v.classTime, status: v.status, platform, packageId });
      continue;
    }
    newVisits.push({ id: crypto.randomUUID(), userId, packageId, ext, date: v.classDate,
      time: v.classTime ?? null, className: v.className ?? null, status: v.status, payment: v.payment ?? null, platform });
  }

  const summary = {
    rows: raw.length,
    contacts: people.size,
    newContacts: newUsers.length,
    withoutPhone: [...people.values()].filter((p) => !p.phone).length,
    packages: newPacks.length,
    visits: newVisits.length,
    bookings: bookings.filter((b) => b.status === "booked").length,
    firstTime: packList.filter((p) => JSON.parse(catalog.get(p.name.trim().toLowerCase())?.rules ?? "{}").firstPurchaseOnly).length,
    issues: issues.slice(0, 20),
    issueCount: issues.length,
  };
  if (!commit) return summary;

  await db.batch([
    db.prepare(
      `INSERT INTO users (id, public_id, phone, email, first_name, last_name, birthday, external_source, external_id, created_by, created_at)
       SELECT j.value ->> 'id', j.value ->> 'pub', j.value ->> 'phone', j.value ->> 'email', j.value ->> 'firstName', j.value ->> 'lastName',
              j.value ->> 'birthday', 'fitune', j.value ->> 'email', ?, ? FROM json_each(?) j WHERE true ON CONFLICT DO NOTHING`,
    ).bind(staffId, at, JSON.stringify(newUsers)),
    db.prepare(
      `UPDATE users SET external_source = COALESCE(external_source, 'fitune'), external_id = COALESCE(external_id, j.email),
              phone = COALESCE(users.phone, j.phone), birthday = COALESCE(users.birthday, j.birthday)
       FROM (SELECT value ->> 'id' AS id, value ->> 'email' AS email, value ->> 'phone' AS phone, value ->> 'birthday' AS birthday FROM json_each(?)) j
       WHERE users.id = j.id`,
    ).bind(JSON.stringify(updates)),
    db.prepare(
      `INSERT INTO client_packages (id, user_id, source, external_id, name, credits_total, purchased_on, expires_on, created_at, product_id, booking_rules)
       SELECT j.value ->> 'id', j.value ->> 'userId', 'fitune', j.value ->> 'ext', j.value ->> 'name', j.value ->> 'credits',
              j.value ->> 'purchasedOn', j.value ->> 'expiresOn', ?,
              (SELECT product_id FROM package_product_aliases WHERE name = j.value ->> 'name'),
              COALESCE((SELECT p.booking_rules FROM products p JOIN package_product_aliases a ON a.product_id = p.id WHERE a.name = j.value ->> 'name'), '{}') FROM json_each(?) j WHERE true
       ON CONFLICT (id) DO UPDATE SET external_id = excluded.external_id, purchased_on = excluded.purchased_on, expires_on = excluded.expires_on`,
    ).bind(at, JSON.stringify([...newPacks, ...refreshed])),
    db.prepare(
      `INSERT INTO client_visits (id, user_id, package_id, source, external_id, class_date, class_time, class_name, status, payment, platform, created_at)
       SELECT j.value ->> 'id', j.value ->> 'userId', j.value ->> 'packageId', 'fitune', j.value ->> 'ext', j.value ->> 'date',
              j.value ->> 'time', j.value ->> 'className', j.value ->> 'status', j.value ->> 'payment', j.value ->> 'platform', ? FROM json_each(?) j WHERE true
       ON CONFLICT DO UPDATE SET package_id = COALESCE(excluded.package_id, client_visits.package_id), payment = COALESCE(excluded.payment, client_visits.payment),
              -- A visit the platform validated (0048) stays attended with that platform.
              status = CASE WHEN client_visits.platform_checkin_at IS NULL THEN excluded.status ELSE client_visits.status END,
              platform = CASE WHEN client_visits.platform_checkin_at IS NULL THEN COALESCE(excluded.platform, client_visits.platform) ELSE client_visits.platform END`,
    ).bind(at, JSON.stringify(newVisits)),
    // Every imported class and package belongs to the client with the email in its
    // Fitune id. Undoes earlier merges of two accounts that shared a phone. Only the
    // rows in this file, found by their unique key, and the owner by the indexed
    // Fitune id: matching every row against every client read ~1M rows per part
    // and spent the free plan's daily reads (27-oct).
    ...([["client_visits", newVisits.map((v) => v.ext)], ["client_packages", [...newPacks, ...refreshed].map((p) => p.ext)]] as const).map(([t, exts]) => db.prepare(
      `UPDATE ${t} SET user_id = m.uid
       FROM (SELECT j.value AS ext,
                    (SELECT u.id FROM users u WHERE u.external_source = 'fitune' AND u.external_id = lower(substr(j.value, 1, instr(j.value, '|') - 1))
                       AND u.deleted_at IS NULL) AS uid
             FROM json_each(?1) j) m
       WHERE ${t}.source = 'fitune' AND ${t}.external_id IN (SELECT value FROM json_each(?1))
         AND ${t}.external_id = m.ext AND m.uid IS NOT NULL AND ${t}.user_id <> m.uid`,
    ).bind(JSON.stringify(exts))),
  ]);
  if (kind === "attendance") {
    // A class that already happened and was booked from Fitune: its booking takes Fitune's outcome.
    const { results: confirmed } = await db.prepare(
      "SELECT external_id AS ext, platform FROM client_visits WHERE source = 'fitune' AND platform_checkin_at IS NOT NULL AND external_id IN (SELECT value FROM json_each(?))",
    ).bind(JSON.stringify(newVisits.map((v) => v.ext))).all<{ ext: string; platform: string }>();
    const byPlatform = new Map(confirmed.map((r) => [r.ext, r.platform]));
    const past = newVisits.map((v) => {
      const p = byPlatform.get(v.ext);
      return { ext: v.ext, userId: v.userId, date: v.date, time: v.time ?? "", status: p ? "attended" : v.status, platform: p ?? v.platform, packageId: v.packageId, past: true };
    });
    const sync = await syncFituneBookings(c, [...bookings, ...past], staffId);
    return { ...summary, bookings: sync.created, bookingsUpdated: sync.updated, issues: [...summary.issues, ...sync.issues].slice(0, 20), issueCount: summary.issueCount + sync.issues.length };
  }
  return summary;
}

// The Chrome extension (Fitune bookings, platform check-ins) signs with
// FITUNE_SYNC_TOKEN and acts as the studio owner: the first admin account. The
// imports record who brought the rows; only the id is read. Returns a response
// when the request may not go on.
export async function extensionAuth(c: Context<AppEnv>): Promise<Response | null> {
  const want = c.env.FITUNE_SYNC_TOKEN;
  const got = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!want || !got || (await sha256(got)) !== (await sha256(want))) return c.json({ error: "not_authenticated" }, 401);
  const admins = c.env.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const owner = await c.env.DB.prepare("SELECT id FROM users WHERE lower(email) IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL ORDER BY created_at LIMIT 1")
    .bind(JSON.stringify(admins)).first<{ id: string }>();
  if (!owner) return c.json({ error: "no_admin" }, 500);
  c.set("user", { id: owner.id } as SessionUser);
  return null;
}

export function registerMessageRoutes(app: Hono<AppEnv>) {
  const staff = requireRole("staff");
  const admin = requireRole("admin");

  // The follow-up queue, each message already written and with its WhatsApp link.
  app.get("/staff/messages/queue", staff, async (c) => {
    const [items, tpls] = await Promise.all([followUps(c.env), templates(c.env)]);
    const byKey = new Map(tpls.map((t) => [t.key, t]));
    return c.json({
      apiEnabled: apiEnabled(c.env),
      items: items.map((f) => {
        const t = byKey.get(f.templateKey);
        const text = t && t.active ? render(t.body, varsFor(f)) : "";
        return { ...f, text, waUrl: f.phone && text ? waLink(f.phone, text) : null };
      }),
    });
  });

  // Record what happened with one follow-up (or a free message): sent from the
  // studio's WhatsApp, or skipped. The trigger makes it happen once.
  app.post("/staff/messages/log", staff, async (c) => {
    const b = await c.req.json<{ userId?: string; templateKey?: string | null; triggerKey?: string | null; text?: string; status?: string }>();
    if (b.status !== "sent" && b.status !== "skipped") return bad(c, "invalid_status");
    const u = await c.env.DB.prepare("SELECT phone, marketing_opt_in AS optIn FROM users WHERE id = ? AND deleted_at IS NULL").bind(b.userId ?? "").first<{ phone: string | null; optIn: number }>();
    if (!u) return bad(c, "member_not_found", 404);
    if (b.status === "sent") {
      const template = b.templateKey ? (await templates(c.env)).find((t) => t.key === b.templateKey) : null;
      if ((template?.purpose === "marketing" || b.triggerKey?.startsWith("promo:")) && !u.optIn) return bad(c, "marketing_consent_required", 409);
    }
    if (b.status === "sent" && !u.phone) return bad(c, "invalid_phone");
    const id = crypto.randomUUID();
    const res = await c.env.DB.prepare(
      `INSERT INTO message_log (id, user_id, template_key, trigger_key, channel, phone, body, status, sent_by, created_at)
       VALUES (?, ?, ?, ?, 'whatsapp_link', ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    ).bind(id, b.userId, b.templateKey ?? null, b.triggerKey ?? null, u.phone ?? "", (b.text ?? "").slice(0, 2000), b.status, c.get("user").id, now()).run();
    if (!res.meta.changes) return bad(c, "already_sent", 409);
    return c.json({ id });
  });

  // Option B: the same follow-up, delivered by the Cloud API instead of a person.
  app.post("/staff/messages/send-api", staff, async (c) => {
    if (!apiEnabled(c.env)) return bad(c, "whatsapp_api_disabled", 409);
    const b = await c.req.json<{ triggerKey?: string }>();
    const f = (await followUps(c.env)).find((x) => x.triggerKey === b.triggerKey);
    if (!f || !f.phone) return bad(c, "not_found", 404);
    const t = (await templates(c.env)).find((x) => x.key === f.templateKey);
    if (!t) return bad(c, "not_found", 404);
    const vars = varsFor(f);
    const id = crypto.randomUUID();
    try {
      const providerId = await sendTemplate(c.env, f.phone, t, vars);
      await c.env.DB.prepare(
        `INSERT INTO message_log (id, user_id, template_key, trigger_key, channel, phone, body, status, provider_message_id, sent_by, created_at)
         VALUES (?, ?, ?, ?, 'whatsapp_api', ?, ?, 'sent', ?, ?, ?)`,
      ).bind(id, f.userId, t.key, f.triggerKey, f.phone, render(t.body, vars), providerId, c.get("user").id, now()).run();
      return c.json({ id });
    } catch (e) {
      return c.json({ error: "whatsapp_send_failed", detail: (e as Error).message }, 502);
    }
  });

  app.post("/staff/messages/:id/void", staff, async (c) => {
    const res = await c.env.DB.prepare("UPDATE message_log SET voided_at = ? WHERE id = ? AND voided_at IS NULL AND channel = 'whatsapp_link'")
      .bind(now(), c.req.param("id")).run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  app.get("/staff/messages/history", staff, async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT m.id, m.user_id AS userId, TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name, m.template_key AS templateKey,
              t.name AS templateName, m.channel, m.status, m.body, m.created_at AS createdAt, COALESCE(s.first_name, s.email) AS sentBy
       FROM message_log m JOIN users u ON u.id = m.user_id LEFT JOIN users s ON s.id = m.sent_by
       LEFT JOIN message_templates t ON t.key = m.template_key
       WHERE m.voided_at IS NULL ORDER BY m.created_at DESC LIMIT 100`,
    ).all();
    return c.json({ messages: results });
  });

  // A phone found by reception for someone Fitune had without one.
  app.post("/staff/messages/phone", staff, async (c) => {
    const b = await c.req.json<{ userId?: string; phone?: string }>();
    const phone = normalizePhone(b.phone ?? "");
    if (!phone) return bad(c, "invalid_phone");
    const taken = await c.env.DB.prepare("SELECT 1 FROM users WHERE phone = ? AND deleted_at IS NULL").bind(phone).first();
    if (taken) return bad(c, "phone_taken", 409);
    const res = await c.env.DB.prepare(
      "UPDATE users SET phone = ?, phone_status = NULL, phone_checked_at = NULL WHERE id = ? AND (phone IS NULL OR phone_status = 'invalid') AND deleted_at IS NULL",
    ).bind(phone, b.userId ?? "").run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  // Reception checked the number in WhatsApp: the chat opened (verified) or WhatsApp
  // said it is not on WhatsApp (invalid). An invalid number can be replaced.
  app.post("/staff/messages/phone-check", staff, async (c) => {
    const b = await c.req.json<{ userId?: string; status?: string }>();
    if (b.status !== "verified" && b.status !== "invalid") return bad(c, "invalid_status");
    const res = await c.env.DB.prepare(
      "UPDATE users SET phone_status = ?, phone_checked_at = ?, phone_checked_by = ? WHERE id = ? AND phone IS NOT NULL AND deleted_at IS NULL",
    ).bind(b.status, now(), c.get("user").id, b.userId ?? "").run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  app.get("/admin/messages/templates", admin, async (c) => c.json({ templates: await templates(c.env), apiEnabled: apiEnabled(c.env) }));

  app.put("/admin/messages/templates/:key", admin, async (c) => {
    const b = await c.req.json<{ body?: string; active?: boolean; waTemplateName?: string | null }>();
    const body = (b.body ?? "").trim();
    if (!body || body.length > 1000) return bad(c, "invalid_template");
    const res = await c.env.DB.prepare(
      `UPDATE message_templates SET body = ?, active = COALESCE(?, active), wa_template_name = CASE WHEN ? THEN ? ELSE wa_template_name END,
         updated_by = ?, updated_at = ? WHERE key = ?`,
    ).bind(body, b.active === undefined ? null : b.active ? 1 : 0, b.waTemplateName !== undefined ? 1 : 0, b.waTemplateName ?? null,
      c.get("user").id, now(), c.req.param("key")).run();
    if (!res.meta.changes) return bad(c, "not_found", 404);
    return c.json({ ok: true });
  });

  app.post("/admin/fitune/import", admin, async (c) => {
    const b = await c.req.json<{ kind?: string; rows?: unknown[]; commit?: boolean }>();
    if (b.kind !== "packs" && b.kind !== "attendance" && b.kind !== "contacts") return bad(c, "invalid_kind");
    if (!Array.isArray(b.rows) || !b.rows.length) return bad(c, "empty_import");
    if (b.rows.length > MAX_ROWS) return bad(c, "import_too_large");
    return c.json(await importFitune(c, b.kind, b.rows, b.commit === true));
  });

  // ---------- Live bookings from Fitune ----------
  // Fitune has no API and its admin sits behind a bot check, so the server cannot
  // read it. A Chrome extension on the studio's computer, signed in to Fitune's
  // admin, posts every class's bookings here every few minutes as attendance rows:
  // they go through the same import as the CSV report, with the same keys, so the
  // report later only confirms them. Classes it read whose Fitune booking is gone
  // (moved or deleted) are cancelled here too.
  app.post("/fitune/live", async (c) => {
    const denied = await extensionAuth(c);
    if (denied) return denied;
    const b = await c.req.json<{ rows?: unknown[]; scanned?: unknown[] }>().catch(() => ({}) as { rows?: unknown[]; scanned?: unknown[] });
    if (!Array.isArray(b.rows) || !Array.isArray(b.scanned)) return bad(c, "empty_import");
    if (b.rows.length > MAX_ROWS) return bad(c, "import_too_large");

    // Someone Fitune shows without an email (a platform user) still takes a bed:
    // a generic contact per Fitune account until the report says who she is.
    const rows = b.rows.map((r) => {
      const row = { ...(r as Record<string, unknown>) };
      if (!normalizeEmail(row.email) && typeof row.fituneUserId === "number") {
        row.email = `fitune-${row.fituneUserId}@sin-correo.invalid`;
        row.name = (typeof row.name === "string" && row.name.trim()) || "Persona Fitune";
      }
      return row;
    });
    const result = rows.length ? await importFitune(c, "attendance", rows, true) : { bookings: 0, issues: [] as string[] };

    const scanned = b.scanned.filter((k): k is string => typeof k === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(k));
    const exts = rows.map((r) => `${normalizeEmail(r.email)}|${r.classDate}T${normalizeTime(r.classTime) ?? ""}`);
    const gone = scanned.length ? await c.env.DB.prepare(
      `UPDATE bookings SET status = 'cancelled', bed = NULL, package_id = NULL, updated_at = ?1
       WHERE source = 'fitune' AND status = 'booked' AND class_date || ' ' || class_time IN (SELECT value FROM json_each(?2))
         AND external_id NOT IN (SELECT value FROM json_each(?3))`,
    ).bind(now(), JSON.stringify(scanned), JSON.stringify(exts)).run() : null;

    const status = { at: now(), classes: scanned.length, rows: rows.length, cancelled: gone?.meta.changes ?? 0, result };
    await c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES ('fitune_live', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify(status)).run();
    return c.json(status);
  });

  // When the extension last brought Fitune's bookings, for the staff screens.
  app.get("/staff/fitune/live", staff, async (c) => {
    const r = await c.env.DB.prepare("SELECT value FROM studio_settings WHERE key = 'fitune_live'").first<{ value: string }>();
    return c.json(r ? JSON.parse(r.value) : { at: null });
  });

  // Cloud API delivery receipts (option B). Meta calls this once the webhook is set up.
  app.get("/webhooks/whatsapp", (c) => {
    const ok = c.req.query("hub.mode") === "subscribe" && c.env.WHATSAPP_VERIFY_TOKEN && c.req.query("hub.verify_token") === c.env.WHATSAPP_VERIFY_TOKEN;
    return ok ? c.text(c.req.query("hub.challenge") ?? "") : c.text("forbidden", 403);
  });
  app.post("/webhooks/whatsapp", async (c) => {
    const body = await c.req.text();
    if (!await verifyWhatsAppSignature(c.env, body, c.req.header("X-Hub-Signature-256"))) return c.text("forbidden", 403);
    let data: unknown;
    try { data = JSON.parse(body); } catch { return c.text("invalid payload", 400); }
    const statuses = ((data as { entry?: { changes?: { value?: { statuses?: { id: string; status: string }[] } }[] }[] }).entry ?? [])
      .flatMap((e) => e.changes ?? []).flatMap((ch) => ch.value?.statuses ?? [])
      .filter((s) => ["delivered", "read", "failed"].includes(s.status));
    if (statuses.length) {
      await c.env.DB.prepare(
        `UPDATE message_log SET status = j.status FROM (SELECT value ->> 'id' AS id, value ->> 'status' AS status FROM json_each(?)) j
         WHERE message_log.provider_message_id = j.id`,
      ).bind(JSON.stringify(statuses)).run();
    }
    return c.text("ok");
  });
}
