import { maybePushMilestone, pushPromotion } from "./push";
import { parseRules, permitsTime, rulesLabel, TAKES_CREDIT, USED_SQL } from "./package-rules";
import { milestoneTagsForRoster, routineSuggestionFor } from "./mystats";
import { resolveClassType, validClassGroup } from "./class-catalogs";
import type { Context, Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { customerByPublicId, now } from "./db";
import { STUDIO_BEDS } from "./rules";
import { isDate, localToday, offsetHours } from "./util";
import { capReached } from "./platform-cap";

// Phase 2: classes booked in the app. A class is (date, time) because the studio
// gives one class per hour. Bookings are the source of truth for who is in a
// class; when one is attended or missed it is mirrored into client_visits so
// retention, insights and the client profile keep reading one table.

type Ctx = Context<AppEnv>;
type Via = "package" | "fitpass" | "totalpass" | "wellhub" | "courtesy";
export const VIAS: Via[] = ["package", "fitpass", "totalpass", "wellhub", "courtesy"];
const PLATFORMS: Via[] = ["fitpass", "totalpass", "wellhub"];
const LIVE = "('booked', 'attended', 'no_show')"; // holds a bed

export { USED_SQL };

export interface Settings { clientBooking: boolean; cancelHours: number; bookingDays: number; weeklyLimit: number; waiverText: string; reminderHours: number }

export async function settings(env: Env): Promise<Settings> {
  const { results } = await env.DB.prepare("SELECT key, value FROM studio_settings").all<{ key: string; value: string }>();
  const m = new Map(results.map((r) => [r.key, r.value]));
  return {
    clientBooking: m.get("client_booking") === "1",
    cancelHours: Number(m.get("cancel_hours") ?? 12),
    bookingDays: Number(m.get("booking_days") ?? 14),
    weeklyLimit: Number(m.get("weekly_limit") ?? 0),
    waiverText: m.get("waiver_text") ?? "",
    reminderHours: Number(m.get("reminder_hours") ?? 2),
  };
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
// The studio's wall clock as "YYYY-MM-DD HH:MM".
const localNow = (env: Env) => new Date(Date.now() + offsetHours(env) * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
// Hours from now until the class starts (negative once it started).
const hoursUntil = (env: Env, date: string, time: string) =>
  (Date.parse(`${date}T${time}:00Z`) - Date.parse(`${localNow(env).replace(" ", "T")}:00Z`)) / 3_600_000;
const weekRange = (d: string) => { const mon = addDays(d, 1 - weekdayOf(d)); return [mon, addDays(mon, 6)] as const; };

export interface ClassRow { date: string; time: string; name: string; teacher: string; teacherId: string; classTypeId: string | null; scheduleId: string | null; planId: string | null; caps: Partial<Record<Via, number>> | null; client: string | null; needsTeacher?: number }

// The classes given on each date: the timetable (with that day's teacher), plus
// extras, minus classes recorded as cancelled. Client-only classes (Koltin) are
// kept for reception but marked, so the public calendar can leave them out.
export async function classesBetween(env: Env, from: string, to: string, includeUnassigned = false): Promise<ClassRow[]> {
  const db = env.DB;
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const res = await db.batch(dates.flatMap((d) => [
    db.prepare(
      `SELECT ?1 AS date, s.class_time AS time, COALESCE(s.class_name, (SELECT name FROM class_types WHERE id = 'class-default')) AS name, COALESCE(kt.name, ot.name, t.name) AS teacher, COALESCE(k.teacher_id, o.teacher_id, s.teacher_id) AS teacherId,
              s.class_type_id AS classTypeId, s.id AS scheduleId, NULL AS planId, s.platform_caps AS caps, src.name AS client,
              k.id IS NULL AND COALESCE(ot.active, t.active) = 0 AS needsTeacher
       FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id
       LEFT JOIN class_day_plan o ON o.schedule_id = s.id AND o.class_date = ?1 AND o.kind = 'override' AND o.voided_at IS NULL
       LEFT JOIN teachers ot ON ot.id = o.teacher_id
       LEFT JOIN teacher_classes k ON ?3 = 1 AND k.schedule_id = s.id AND k.class_date = ?1 AND k.voided_at IS NULL
       LEFT JOIN teachers kt ON kt.id = k.teacher_id
       LEFT JOIN income_sources src ON src.id = s.source_id
       WHERE s.active = 1 AND s.weekday = ?2 AND (s.starts_on IS NULL OR s.starts_on <= ?1) AND (s.ends_on IS NULL OR s.ends_on >= ?1)
         AND (COALESCE(ot.active, t.active) = 1 OR ?3 = 1)
         AND NOT EXISTS (SELECT 1 FROM teacher_classes k WHERE k.schedule_id = s.id AND k.class_date = ?1 AND k.voided_at IS NULL AND k.cancelled = 1)`,
    ).bind(d, weekdayOf(d), Number(includeUnassigned)),
    db.prepare(
      `SELECT p.class_date AS date, p.class_time AS time, COALESCE(p.class_name, (SELECT name FROM class_types WHERE id = 'class-default')) AS name, COALESCE(kt.name, t.name) AS teacher, COALESCE(k.teacher_id, t.id) AS teacherId,
              p.class_type_id AS classTypeId, NULL AS scheduleId, p.id AS planId, NULL AS caps, src.name AS client,
              k.id IS NULL AND t.active = 0 AS needsTeacher
       FROM class_day_plan p JOIN teachers t ON t.id = p.teacher_id
       LEFT JOIN teacher_classes k ON ?2 = 1 AND k.day_plan_id = p.id AND k.voided_at IS NULL
       LEFT JOIN teachers kt ON kt.id = k.teacher_id
       LEFT JOIN income_sources src ON src.id = p.source_id
       WHERE p.class_date = ?1 AND p.kind = 'extra' AND p.voided_at IS NULL AND p.class_time IS NOT NULL AND (t.active = 1 OR ?2 = 1)
         AND NOT EXISTS (SELECT 1 FROM teacher_classes k WHERE k.day_plan_id = p.id AND k.voided_at IS NULL AND k.cancelled = 1)`,
    ).bind(d, Number(includeUnassigned)),
  ]));
  return res.flatMap((r) => r.results as (Omit<ClassRow, "caps"> & { caps: string | null })[])
    .map((r) => ({ ...r, caps: r.caps ? safeCaps(r.caps) : null }))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
const safeCaps = (s: string) => { try { return JSON.parse(s) as Partial<Record<Via, number>>; } catch { return null; } };

async function classAt(env: Env, date: string, time: string) {
  return (await classesBetween(env, date, date)).find((k) => k.time === time) ?? null;
}

export interface BookingRow { id: string; user_id: string; class_date: string; class_time: string; bed: number | null; via: Via; package_id: string | null; status: string; created_at: string; source?: string; external_id?: string | null }

// The package a booking takes its credit from: valid on the class day, with a
// class left, the one that expires first. Terms are snapshots of editable rules.
// Imported packages without an expiry count for 62 days.
async function pickPackage(env: Env, userId: string, date: string, time: string) {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.credits_total AS credits, p.expires_on AS expiresOn, p.booking_rules AS rules, ${USED_SQL()} AS used,
       ((SELECT COUNT(*) FROM bookings b WHERE b.package_id = p.id AND b.class_date = ?2 AND b.status IN ${TAKES_CREDIT}) +
        (SELECT COUNT(*) FROM client_visits v WHERE v.package_id = p.id AND v.class_date = ?2 AND v.status = 'attended' AND v.source <> 'slou' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.external_id = v.external_id))) AS usedDay
     FROM client_packages p
     WHERE p.user_id = ?1 AND COALESCE(p.purchased_on, '0000') <= ?2
       AND (p.expires_on >= ?2 OR (p.expires_on IS NULL AND p.purchased_on >= ?3))
     ORDER BY COALESCE(p.expires_on, '9999'), p.purchased_on`,
  ).bind(userId, date, addDays(date, -62)).all<{ id: string; name: string; credits: number | null; expiresOn: string | null; rules: string; used: number; usedDay: number }>();
  return results.find((p) => {
    const rules = parseRules(p.rules);
    return (p.credits == null || p.used < p.credits) && permitsTime(rules, date, time) && (!rules.dailyLimit || p.usedDay < rules.dailyLimit);
  }) ?? null;
}

type BookError = { error: string; status: 400 | 403 | 404 | 409 };

// ---------- Bookings brought over from Fitune ----------
// While Fitune still takes bookings, its upcoming classes are copied here so
// reception sees them in the class list and the app does not sell those beds.
// Fitune has no beds on this plan: each one gets the first free bed.
export interface FituneBooking { className?: string | null; ext: string; userId: string; date: string; time: string; status: string; platform: string | null; packageId: string | null; past?: boolean }

const viaOf = (platform: string | null): Via =>
  platform === "fitpass" || platform === "totalpass" || platform === "wellhub" ? platform : platform ? "courtesy" : "package";

export async function syncFituneBookings(c: Ctx, items: FituneBooking[], staffId: string) {
  const db = c.env.DB, at = now();
  const issues: string[] = [];
  let created = 0, updated = 0;
  const today = localToday(c.env);
  const { results: known } = await db.prepare("SELECT * FROM bookings WHERE external_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(items.map((i) => i.ext))).all<BookingRow>();
  const byExt = new Map(known.map((b) => [b.external_id!, b]));
  const stmts: D1PreparedStatement[] = [];
  const upcoming = items.filter((i) => !i.past && i.status === "booked").sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const importedClasses = upcoming.length ? await classesBetween(c.env, upcoming[0].date, upcoming[upcoming.length - 1].date) : [];
  for (const i of upcoming) {
    const cls = importedClasses.find((x) => x.date === i.date && x.time === i.time);
    if (!cls) issues.push(`${i.date} ${i.time}: la clase de Fitune no está en el horario de SLOU`);
    else if (i.className?.trim() && i.className.trim().toLocaleLowerCase() !== cls.name.trim().toLocaleLowerCase()) issues.push(`${i.date} ${i.time}: Fitune indica «${i.className}» y SLOU «${cls.name}»; revisar horario`);
    const previous = byExt.get(i.ext);
    if (previous && (previous.class_date !== i.date || previous.class_time !== i.time)) issues.push(`${i.date} ${i.time}: Fitune cambió el horario de una reserva importada; revisar en recepción`);
  }

  // What Fitune says now about classes already copied: cancelled, or how it went.
  for (const i of items) {
    const b = byExt.get(i.ext);
    if (!b) continue;
    const status = i.status === "cancelled" ? "cancelled" : i.status === "attended" || i.status === "no_show" ? i.status : null;
    if (!status) continue;
    if (status !== b.status) {
      stmts.push(db.prepare(
        `UPDATE bookings SET status = ?1, bed = CASE WHEN ?1 = 'cancelled' THEN NULL ELSE bed END,
                package_id = CASE WHEN ?1 = 'cancelled' THEN NULL ELSE package_id END, updated_at = ?2 WHERE id = ?3`,
      ).bind(status, at, b.id));
      updated++;
    }
    // Fitune's visit is the record of how it went; a mirror made here would count it twice.
    if (i.past || status === "cancelled") stmts.push(db.prepare("DELETE FROM client_visits WHERE source = 'slou' AND external_id = ?").bind(b.id));
  }

  // New upcoming classes: a booking with the first free bed.
  const fresh = items.filter((i) => !i.past && i.status === "booked" && !byExt.has(i.ext)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (fresh.length) {
    const from = fresh[0].date, to = fresh[fresh.length - 1].date;
    const classes = importedClasses;
    const { results: live } = await db.prepare(`SELECT user_id, class_date, class_time, bed FROM bookings WHERE class_date BETWEEN ? AND ? AND status IN ${LIVE}`)
      .bind(from, to).all<{ user_id: string; class_date: string; class_time: string; bed: number | null }>();
    const beds = new Map<string, Set<number>>();
    const people = new Set<string>();
    for (const r of live) {
      const k = `${r.class_date} ${r.class_time}`;
      if (!beds.has(k)) beds.set(k, new Set());
      if (r.bed) beds.get(k)!.add(r.bed);
      people.add(`${r.user_id} ${k}`);
    }
    for (const i of fresh) {
      const k = `${i.date} ${i.time}`;
      const cls = classes.find((x) => x.date === i.date && x.time === i.time);
      if (!cls) continue;
      if (people.has(`${i.userId} ${k}`)) continue; // already booked here by reception
      const taken = beds.get(k) ?? new Set<number>();
      const bed = Array.from({ length: STUDIO_BEDS }, (_, n) => n + 1).find((n) => !taken.has(n)) ?? null;
      if (bed == null) issues.push(`${i.date} ${i.time}: más de ${STUDIO_BEDS} personas; excede el cupo disponible`);
      else taken.add(bed);
      beds.set(k, taken);
      people.add(`${i.userId} ${k}`);
      const via = viaOf(i.platform);
      stmts.push(db.prepare(
        `INSERT INTO bookings (id, user_id, class_date, class_time, schedule_id, day_plan_id, bed, via, platform, package_id, status, source, external_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', 'fitune', ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).bind(crypto.randomUUID(), i.userId, i.date, i.time, cls.scheduleId, cls.planId, bed, via, via === "courtesy" && i.platform && i.platform !== "courtesy" ? i.platform : null, via === "package" ? i.packageId : null, i.ext, staffId, at));
      created++;
    }
  }
  // Upcoming Fitune classes imported earlier as visits (with a time, or the contact
  // report's next booking without one) now live as bookings.
  if (items.some((i) => !i.past)) stmts.push(db.prepare("DELETE FROM client_visits WHERE source = 'fitune' AND status = 'booked' AND class_date >= ?").bind(today));
  for (let n = 0; n < stmts.length; n += 50) await db.batch(stmts.slice(n, n + 50));
  return { created, updated, issues };
}

// Every booking, from the app or from reception, goes through here.
async function book(c: Ctx, o: { userId: string; date: string; time: string; via: Via; bed?: number | null; waitlist?: boolean; byClient: boolean }): Promise<BookError | { booking: BookingRow }> {
  const env = c.env, db = env.DB, cfg = await settings(env);
  if (!isDate(o.date) || typeof o.time !== "string" || !/^\d{2}:\d{2}$/.test(o.time)) return { error: "invalid_date", status: 400 };
  if (!VIAS.includes(o.via)) return { error: "invalid_via", status: 400 };
  const k = await classAt(env, o.date, o.time);
  if (!k) return { error: "class_not_found", status: 404 };
  const hours = hoursUntil(env, o.date, o.time);
  if (o.byClient) {
    if (!cfg.clientBooking) return { error: "booking_closed", status: 403 };
    if (k.client) return { error: "class_not_found", status: 404 };
    if (hours <= 0) return { error: "class_started", status: 409 };
    if (o.date > addDays(localToday(env), cfg.bookingDays)) return { error: "too_far_ahead", status: 409 };
    const u = await db.prepare("SELECT waiver_accepted_at FROM users WHERE id = ?").bind(o.userId).first<{ waiver_accepted_at: string | null }>();
    if (!u?.waiver_accepted_at) return { error: "waiver_required", status: 409 };
  }
  const mine = await db.prepare(`SELECT 1 FROM bookings WHERE user_id = ? AND class_date = ? AND class_time = ? AND status IN ('booked', 'waitlist', 'attended', 'no_show')`)
    .bind(o.userId, o.date, o.time).first();
  if (mine) return { error: "already_booked", status: 409 };
  const { results: inClass } = await db.prepare(`SELECT bed, via FROM bookings WHERE class_date = ? AND class_time = ? AND status IN ${LIVE}`)
    .bind(o.date, o.time).all<{ bed: number; via: Via }>();
  if (PLATFORMS.includes(o.via) && k.caps?.[o.via] != null && inClass.filter((b) => b.via === o.via).length >= k.caps[o.via]!) return { error: "platform_full", status: 409 };
  if (cfg.weeklyLimit > 0 && o.via === "package") {
    const [mon, sun] = weekRange(o.date);
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND class_date BETWEEN ? AND ? AND status IN ${TAKES_CREDIT}`)
      .bind(o.userId, mon, sun).first<{ n: number }>();
    if ((n?.n ?? 0) >= cfg.weeklyLimit) return { error: "weekly_limit", status: 409 };
  }
  let packageId: string | null = null;
  if (o.via === "package") {
    const p = await pickPackage(env, o.userId, o.date, o.time);
    if (!p) return { error: "no_credits", status: 409 };
    packageId = p.id;
  }
  const taken = new Set(inClass.map((b) => b.bed));
  const full = taken.size >= STUDIO_BEDS;
  let bed: number | null = null;
  if (full) {
    if (!o.waitlist) return { error: "class_full", status: 409 };
    packageId = null; // the credit is taken when she gets a bed
  } else {
    bed = o.bed ?? null;
    if (bed != null && (!Number.isInteger(bed) || bed < 1 || bed > STUDIO_BEDS)) return { error: "invalid_bed", status: 400 };
    if (bed != null && taken.has(bed)) return { error: "bed_taken", status: 409 };
    bed = bed ?? Array.from({ length: STUDIO_BEDS }, (_, i) => i + 1).find((n) => !taken.has(n))!;
  }
  const id = crypto.randomUUID();
  try {
    await db.prepare(
      `INSERT INTO bookings (id, user_id, class_date, class_time, schedule_id, day_plan_id, bed, via, package_id, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, o.userId, o.date, o.time, k.scheduleId, k.planId, bed, o.via, packageId, full ? "waitlist" : "booked", c.get("user").id, now()).run();
  } catch (e) {
    if (String(e).includes("package_daily_limit")) return { error: "no_credits", status: 409 };
    if (/UNIQUE/i.test(String(e))) return { error: "bed_taken", status: 409 }; // two people tapped the same bed
    throw e;
  }
  return { booking: (await db.prepare("SELECT * FROM bookings WHERE id = ?").bind(id).first<BookingRow>())! };
}

// When a bed frees up, the first on the waitlist who still has a class left gets it.
async function promoteWaitlist(c: Ctx, date: string, time: string) {
  const db = c.env.DB;
  const cfg = await settings(c.env), klass = await classAt(c.env, date, time);
  if (!klass) return;
  const { results: wait } = await db.prepare("SELECT * FROM bookings WHERE class_date = ? AND class_time = ? AND status = 'waitlist' ORDER BY created_at, id")
    .bind(date, time).all<BookingRow>();
  for (const w of wait) {
    const { results: inClass } = await db.prepare(`SELECT bed, via FROM bookings WHERE class_date = ? AND class_time = ? AND status IN ${LIVE}`).bind(date, time).all<{ bed: number; via: Via }>();
    const taken = new Set(inClass.map((b) => b.bed));
    const bed = Array.from({ length: STUDIO_BEDS }, (_, i) => i + 1).find((n) => !taken.has(n));
    if (!bed) return;
    if (PLATFORMS.includes(w.via) && klass.caps?.[w.via] != null && inClass.filter((b) => b.via === w.via).length >= klass.caps[w.via]!) continue;
    if (w.via === "package" && cfg.weeklyLimit > 0) {
      const [from, to] = weekRange(date);
      const used = await db.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND class_date BETWEEN ? AND ? AND status IN ${TAKES_CREDIT}`).bind(w.user_id, from, to).first<{n:number}>();
      if ((used?.n ?? 0) >= cfg.weeklyLimit) continue;
    }
    let packageId: string | null = null;
    if (w.via === "package") {
      const p = await pickPackage(c.env, w.user_id, date, time);
      if (!p) continue;
      packageId = p.id;
    }
    try {
      const promoted = await db.prepare("UPDATE bookings SET status = 'booked', bed = ?, package_id = ?, updated_at = ?, promoted_at = ? WHERE id = ? AND status = 'waitlist'")
        .bind(bed, packageId, now(), now(), w.id).run();
      if (promoted.meta.changes) c.executionCtx.waitUntil(pushPromotion(c.env, w.user_id, w.id));
    } catch (e) {
      if (/UNIQUE|package_daily_limit/.test(String(e))) continue;
      throw e;
    }
  }
}

// Attended or missed: mirrored into client_visits for reports. A class booked in
// Fitune whose outcome Fitune already reported keeps that visit instead.
function mirror(env: Env, b: BookingRow, status: "attended" | "no_show", className: string) {
  return env.DB.prepare(
    `INSERT INTO client_visits (id, user_id, package_id, source, external_id, class_date, class_time, class_name, status, platform, created_at)
     SELECT ?1, ?2, ?3, 'slou', ?4, ?5, ?6, ?7, ?8, ?9, ?10
     WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.id = ?4 AND b.status = ?8)
       AND NOT EXISTS (SELECT 1 FROM client_visits x WHERE x.source = 'fitune' AND x.external_id = ?11)
     ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO UPDATE SET status = excluded.status, package_id = excluded.package_id`,
  ).bind(crypto.randomUUID(), b.user_id, b.package_id, b.id, b.class_date, b.class_time, className, status,
    b.via === "package" ? null : b.via, now(), b.external_id ?? "");
}

// A kiosk can only confirm a live reservation, including an idempotent retry.
export async function kioskCheckIn(c: Ctx, b: BookingRow): Promise<boolean> {
  const k = await classAt(c.env, b.class_date, b.class_time);
  if (!k) return false;
  return writeKioskAttendance(c, b, k.name, "attended", false);
}

export async function kioskRosterAttendance(c: Ctx, b: BookingRow, klass: ClassRow, status: "attended" | "no_show") {
  return writeKioskAttendance(c, b, klass.name, status, true);
}

async function writeKioskAttendance(c: Ctx, b: BookingRow, className: string, status: "attended" | "no_show", roster: boolean) {
  // A cancellation between the read and the write must never be turned into attendance.
  const [upd, , result] = await c.env.DB.batch<{ status: string }>([
    c.env.DB.prepare(`UPDATE bookings SET status = ?, updated_by = ?, updated_at = ?
      WHERE id = ? AND status <> ? AND status IN ${roster ? LIVE : "('booked')"}`)
      .bind(status, c.get("user").id, now(), b.id, status),
    mirror(c.env, b, status, className),
    c.env.DB.prepare("SELECT status FROM bookings WHERE id = ?").bind(b.id),
  ]);
  const ok = result.results[0]?.status === status;
  if (ok && status === "attended" && upd.meta.changes) {
    c.executionCtx.waitUntil(maybePushMilestone(c.env, b.user_id));
  }
  return ok;
}

export async function setStatus(c: Ctx, b: BookingRow, status: "attended" | "no_show" | "cancelled" | "late_cancel") {
  const db = c.env.DB;
  const stmts = [db.prepare("UPDATE bookings SET status = ?, bed = CASE WHEN ? IN ('cancelled', 'late_cancel') THEN NULL ELSE bed END, package_id = CASE WHEN ? = 'cancelled' THEN NULL ELSE package_id END, updated_by = ?, updated_at = ? WHERE id = ?")
    .bind(status, status, status, c.get("user").id, now(), b.id)];
  if (status === "attended" || status === "no_show") {
    const k = await classAt(c.env, b.class_date, b.class_time);
    stmts.push(mirror(c.env, b, status, k?.name ?? (await c.env.DB.prepare("SELECT name FROM class_types WHERE id = 'class-default'").first<{ name: string }>())!.name));
  } else {
    // A visit mirrored earlier (checked in by mistake, then cancelled) goes away.
    stmts.push(db.prepare("DELETE FROM client_visits WHERE source = 'slou' AND external_id = ?").bind(b.id));
  }
  await db.batch(stmts);
  if (status === "attended" && b.status !== "attended") c.executionCtx.waitUntil(maybePushMilestone(c.env, b.user_id));
  if ((status === "cancelled" || status === "late_cancel") && b.status === "booked") await promoteWaitlist(c, b.class_date, b.class_time);
}

// Called when reception records a class: whoever was booked and did not check in
// is a no-show; if the class was cancelled, everyone gets the class back.
export async function settleClass(c: Ctx, date: string, time: string | null, cancelled: boolean) {
  if (!time) return;
  const { results } = await c.env.DB.prepare("SELECT * FROM bookings WHERE class_date = ? AND class_time = ? AND status IN ('booked', 'waitlist')")
    .bind(date, time).all<BookingRow>();
  for (const b of results) await setStatus(c, b, cancelled || b.status === "waitlist" ? "cancelled" : "no_show");
}

const err = (c: Ctx, e: BookError) => c.json({ error: e.error }, e.status);
const loadBooking = (env: Env, id: string) => env.DB.prepare("SELECT * FROM bookings WHERE id = ?").bind(id).first<BookingRow>();

// The calendar: each class with its free beds, waitlist and the viewer's own booking.
async function calendar(env: Env, from: string, to: string, userId: string | null, publicOnly: boolean, cancelHours?: number) {
  const classes = (await classesBetween(env, from, to)).filter((k) => !publicOnly || !k.client);
  const { results } = await env.DB.prepare(
    `SELECT id, user_id AS userId, class_date AS date, class_time AS time, bed, status FROM bookings
     WHERE class_date BETWEEN ? AND ? AND status IN ('booked', 'waitlist', 'attended', 'no_show') ORDER BY created_at, id`,
  ).bind(from, to).all<{ id: string; userId: string; date: string; time: string; bed: number | null; status: string }>();
  const { results: details } = await env.DB.prepare("SELECT id, description, duration_minutes AS durationMinutes, level, image_url AS imageUrl FROM class_types").all<{ id: string; description: string | null; durationMinutes: number | null; level: string | null; imageUrl: string | null }>();
  const types = new Map(details.map((t) => [t.id, t]));
  const nowStamp = localNow(env);
  const cancelH = cancelHours ?? (await settings(env)).cancelHours;
  const tzOff = offsetHours(env);
  return classes.map((k) => {
    const here = results.filter((b) => b.date === k.date && b.time === k.time);
    const taken = here.filter((b) => b.bed != null && b.status !== "waitlist").map((b) => b.bed!);
    const mine = userId ? here.find((b) => b.userId === userId) : undefined;
    const waitCount = here.filter((b) => b.status === "waitlist").length;
    const classWallMs = Date.parse(`${k.date}T${k.time}:00Z`);
    const freeCancelLocal = new Date(classWallMs - cancelH * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
    const freeCancelUntil = new Date(classWallMs - (tzOff + cancelH) * 3_600_000).toISOString();
    return {
      date: k.date, time: k.time, name: k.name, teacher: k.teacher, teacherId: k.teacherId, classTypeId: k.classTypeId, details: types.get(k.classTypeId ?? "class-default") ?? null, client: publicOnly ? undefined : k.client,
      takenBeds: taken, free: STUDIO_BEDS - taken.length, waitlist: waitCount, waitlistCount: waitCount,
      freeCancelUntil, freeCancelLocal,
      checkedIn: here.filter((b) => b.status === "attended").length,
      started: `${k.date} ${k.time}` <= nowStamp,
      mine: mine ? { id: mine.id, bed: mine.bed, status: mine.status, position: mine.status === "waitlist" ? here.filter((b) => b.status === "waitlist").findIndex((b) => b.id === mine.id) + 1 : null } : null,
    };
  });
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function registerBookingRoutes(app: Hono<AppEnv>) {
  const staff = requireRole("staff");
  const customer = requireRole("customer");

  // ---------- the client, in the installed app ----------

  app.get("/me/schedule", customer, async (c) => {
    const user = c.get("user");
    const today = localToday(c.env);
    const { results: packs } = await c.env.DB.prepare(
      `SELECT p.id, p.name, p.product_id AS productId, p.credits_total AS credits, p.purchased_on AS purchasedOn, p.expires_on AS expiresOn, p.booking_rules AS rules, ${USED_SQL()} AS used FROM client_packages p
       WHERE p.user_id = ?1 AND (p.expires_on >= ?2 OR (p.expires_on IS NULL AND p.purchased_on >= ?3)) ORDER BY COALESCE(p.expires_on, '9999')`,
    ).bind(user.id, today, addDays(today, -62)).all<{ id: string; name: string; productId: string | null; credits: number | null; purchasedOn: string | null; expiresOn: string | null; rules: string; used: number }>();
    const packages = packs.map(({ rules, ...p }) => {
      const left = p.credits == null ? null : Math.max(p.credits - p.used, 0);
      const daysLeft = p.expiresOn ? daysBetween(today, p.expiresOn) : null;
      const urgency: "ok" | "low" | "expiring" =
        daysLeft != null && daysLeft <= 7 && (left == null || left > 0)
          ? "expiring"
          : left === 1
            ? "low"
            : "ok";
      return { ...p, terms: rulesLabel(parseRules(rules)), left, daysLeft, urgency };
    }).filter((p) => p.left !== 0);
    const historyPage = c.req.query("packageHistory");
    if (historyPage !== undefined) {
      const page = Number(historyPage);
      if (!Number.isSafeInteger(page) || page < 1 || page > 1000) return c.json({ error: "invalid_page" }, 400);
      const pageSize = 20;
      const { results } = await c.env.DB.prepare(
        `SELECT p.id, p.name, p.product_id AS productId, p.credits_total AS credits, p.purchased_on AS purchasedOn, p.expires_on AS expiresOn,
                ${USED_SQL()} AS used
         FROM client_packages p
         WHERE p.user_id = ?1 AND p.id NOT IN (SELECT value FROM json_each(?2))
         ORDER BY COALESCE(p.purchased_on, p.created_at) DESC, p.id LIMIT ?3 OFFSET ?4`,
      ).bind(user.id, JSON.stringify(packages.map((p) => p.id)), pageSize + 1, (page - 1) * pageSize)
        .all<{ id: string; name: string; productId: string | null; credits: number | null; purchasedOn: string | null; expiresOn: string | null; used: number }>();
      return c.json({
        packages,
        history: results.slice(0, pageSize).map((p) => ({
          ...p, left: p.credits == null ? null : Math.max(p.credits - p.used, 0),
          status: p.credits != null && p.used >= p.credits ? "used" : "expired",
        })),
        hasMore: results.length > pageSize,
      });
    }
    const cfg = await settings(c.env);
    const u = await c.env.DB.prepare("SELECT waiver_accepted_at, notify_nudges AS notifyNudges FROM users WHERE id = ?")
      .bind(user.id).first<{ waiver_accepted_at: string | null; notifyNudges: number | null }>();
    const { results: mine } = await c.env.DB.prepare(
      `SELECT id, class_date AS date, class_time AS time, bed, status, via,
       CASE WHEN status = 'waitlist' THEN (SELECT COUNT(*) FROM bookings w WHERE w.class_date = bookings.class_date AND w.class_time = bookings.class_time AND w.status = 'waitlist' AND (w.created_at < bookings.created_at OR (w.created_at = bookings.created_at AND w.id <= bookings.id))) ELSE NULL END AS position FROM bookings
       WHERE user_id = ? AND class_date >= ? AND status IN ('booked', 'waitlist') ORDER BY class_date, class_time`,
    ).bind(user.id, today).all();
    const classes = cfg.clientBooking ? await calendar(c.env, today, addDays(today, cfg.bookingDays), user.id, true, cfg.cancelHours) : [];
    const routineSuggestion = cfg.clientBooking ? await routineSuggestionFor(c.env, user.id, today, classes) : null;
    return c.json({
      open: cfg.clientBooking, cancellationPolicy: `Puedes cancelar hasta ${cfg.cancelHours} horas antes sin consumir la clase. Si cancelas después o no asistes, se descuenta del paquete. No hay cargos monetarios adicionales.`, cancelHours: cfg.cancelHours, reminderHours: cfg.reminderHours, weeklyLimit: cfg.weeklyLimit, beds: STUDIO_BEDS,
      notifyNudges: u?.notifyNudges !== 0,
      waiver: { accepted: !!u?.waiver_accepted_at, text: cfg.waiverText },
      packages,
      classes,
      bookings: mine,
      routineSuggestion,
    });
  });

  app.post("/me/waiver", customer, async (c) => {
    const b = await c.req.json<{ accept?: boolean; notes?: string }>();
    if (b.accept !== true) return c.json({ error: "waiver_required" }, 400);
    const notes = typeof b.notes === "string" ? b.notes.trim().slice(0, 500) || null : null;
    await c.env.DB.prepare("UPDATE users SET waiver_accepted_at = COALESCE(waiver_accepted_at, ?), health_notes = ? WHERE id = ?").bind(now(), notes, c.get("user").id).run();
    return c.json({ ok: true });
  });

  app.post("/me/bookings", customer, async (c) => {
    const b = await c.req.json<{ date?: string; time?: string; bed?: number | null; waitlist?: boolean }>();
    const r = await book(c, { userId: c.get("user").id, date: b.date ?? "", time: b.time ?? "", via: "package", bed: b.bed ?? null, waitlist: b.waitlist === true, byClient: true });
    return "error" in r ? err(c, r) : c.json({ booking: r.booking });
  });

  // Cancelling later than the studio's limit uses the class (cancelación tardía).
  app.post("/me/bookings/:id/cancel", customer, async (c) => {
    const b = await loadBooking(c.env, c.req.param("id"));
    if (!b || b.user_id !== c.get("user").id) return c.json({ error: "not_found" }, 404);
    if (b.status !== "booked" && b.status !== "waitlist") return c.json({ error: "cannot_cancel" }, 409);
    const hours = hoursUntil(c.env, b.class_date, b.class_time);
    if (hours <= 0) return c.json({ error: "class_started" }, 409);
    const late = b.status === "booked" && b.via === "package" && hours < (await settings(c.env)).cancelHours;
    await setStatus(c, b, late ? "late_cancel" : "cancelled");
    return c.json({ ok: true, late });
  });

  // ---------- reception ----------

  // The week (or any range) with each class's beds, for the Clases screen.
  app.get("/staff/bookings/calendar", staff, async (c) => {
    const from = isDate(c.req.query("from")) ? c.req.query("from")! : localToday(c.env);
    const to = isDate(c.req.query("to")) && c.req.query("to")! >= from && c.req.query("to")! <= addDays(from, 31) ? c.req.query("to")! : from;
    return c.json({ classes: await calendar(c.env, from, to, null, false) });
  });

  // The admin's agenda (iOS): every class of 1–7 days with who is in each bed
  // and how she pays (package, Fitpass, TotalPass, Wellhub, courtesy), like Fitune's calendar.
  app.get("/staff/bookings/agenda", staff, async (c) => {
    const from = isDate(c.req.query("from")) ? c.req.query("from")! : localToday(c.env);
    const to = isDate(c.req.query("to")) && c.req.query("to")! >= from && c.req.query("to")! <= addDays(from, 6) ? c.req.query("to")! : from;
    const classes = await classesBetween(c.env, from, to, true);
    const { results } = await c.env.DB.prepare(
      `SELECT b.id, b.user_id AS userId, b.class_date AS date, b.class_time AS time, b.bed, b.via, b.platform, b.status, b.source,
              TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name
       FROM bookings b JOIN users u ON u.id = b.user_id
       WHERE b.class_date BETWEEN ? AND ? AND b.status IN ('booked', 'waitlist', 'attended', 'no_show')
       ORDER BY b.status = 'waitlist', b.bed, b.created_at`,
    ).bind(from, to).all<{ id: string; userId: string; date: string; time: string; bed: number | null; via: string; platform: string | null; status: string; source: string; name: string }>();
    const nowStamp = localNow(c.env);
    return c.json({
      from, to, beds: STUDIO_BEDS, today: localToday(c.env),
      classes: classes.map((k) => ({
        date: k.date, time: k.time, name: k.name, teacher: k.needsTeacher ? "Sin maestra activa" : k.teacher, client: k.client, needsTeacher: k.needsTeacher,
        started: `${k.date} ${k.time}` <= nowStamp,
        bookings: results.filter((b) => b.date === k.date && b.time === k.time).map(({ date: _d, time: _t, ...b }) => b),
      })),
    });
  });

  // Who is in one class: beds, how each one pays, health notes, waitlist.
  app.get("/staff/bookings/roster", staff, async (c) => {
    const date = c.req.query("date") ?? "", time = c.req.query("time") ?? "";
    if (!isDate(date)) return c.json({ error: "invalid_date" }, 400);
    const k = await classAt(c.env, date, time);
    const { results } = await c.env.DB.prepare(
      `SELECT b.id, b.user_id AS userId, b.bed, b.via, b.platform, b.status, b.source, b.created_at AS createdAt,
              TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name, u.phone, u.health_notes AS healthNotes,
              u.waiver_accepted_at IS NOT NULL AS waiver, p.name AS packageName,
              NOT EXISTS (SELECT 1 FROM client_visits v WHERE v.user_id = u.id AND v.status = 'attended' AND v.class_date || ' ' || COALESCE(v.class_time,'00:00') < b.class_date || ' ' || b.class_time) AS firstVisit
       FROM bookings b JOIN users u ON u.id = b.user_id LEFT JOIN client_packages p ON p.id = b.package_id
       WHERE b.class_date = ? AND b.class_time = ? AND b.status IN ('booked', 'waitlist', 'attended', 'no_show')
       ORDER BY b.status = 'waitlist', b.bed, b.created_at`,
    ).bind(date, time).all();
    // Who already used every paid visit of the month on a capped platform (TotalPass: 12),
    // plus discrete attendance milestone and birthday tags for reception/teachers.
    const [cappedRows, milestoneTags] = await Promise.all([
      capReached(c.env.DB, date.slice(0, 7)),
      milestoneTagsForRoster(c.env, date, time, results.map((b) => b.userId as string)),
    ]);
    const capped = new Map(cappedRows.filter((r) => r.userId).map((r) => [r.userId!, r]));
    const bookings = results.map((b) => {
      const uid = b.userId as string;
      const cap = capped.get(uid);
      const milestoneTag = milestoneTags.get(uid) ?? null;
      return cap
        ? { ...b, platformCap: { platform: cap.platformName, visits: cap.visits, cap: cap.cap }, milestoneTag }
        : { ...b, milestoneTag };
    });
    return c.json({ class: k, beds: STUDIO_BEDS, bookings });
  });

  app.post("/staff/bookings", staff, async (c) => {
    const b = await c.req.json<{ userId?: string; publicId?: string; date?: string; time?: string; via?: Via; bed?: number | null; waitlist?: boolean }>();
    const userId = b.userId ?? (b.publicId ? (await customerByPublicId(c.env, b.publicId))?.id : undefined);
    const u = userId ? await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND deleted_at IS NULL").bind(userId).first() : null;
    if (!u) return c.json({ error: "member_not_found" }, 404);
    const r = await book(c, { userId: userId!, date: b.date ?? "", time: b.time ?? "", via: b.via ?? "package", bed: b.bed ?? null, waitlist: b.waitlist === true, byClient: false });
    return "error" in r ? err(c, r) : c.json({ booking: r.booking });
  });

  app.post("/staff/bookings/:id/:action{checkin|noshow|cancel|bed}", staff, async (c) => {
    const b = await loadBooking(c.env, c.req.param("id"));
    if (!b) return c.json({ error: "not_found" }, 404);
    const action = c.req.param("action");
    if (action === "bed") {
      const { bed } = await c.req.json<{ bed?: number }>();
      if (!Number.isInteger(bed) || bed! < 1 || bed! > STUDIO_BEDS || b.bed == null) return c.json({ error: "invalid_bed" }, 400);
      try {
        await c.env.DB.prepare("UPDATE bookings SET bed = ?, updated_by = ?, updated_at = ? WHERE id = ?").bind(bed, c.get("user").id, now(), b.id).run();
      } catch (e) {
        if (String(e).includes("package_daily_limit")) return c.json({ error: "no_credits" }, 409);
        if (/UNIQUE/i.test(String(e))) return c.json({ error: "bed_taken" }, 409);
        throw e;
      }
      return c.json({ ok: true });
    }
    if (b.status === "cancelled" || b.status === "late_cancel" || (b.status === "waitlist" && action !== "cancel")) return c.json({ error: "cannot_change" }, 409);
    if (action === "cancel") {
      const { late } = await c.req.json<{ late?: boolean }>().catch(() => ({ late: false }));
      await setStatus(c, b, late && b.via === "package" ? "late_cancel" : "cancelled");
    } else {
      await setStatus(c, b, action === "checkin" ? "attended" : "no_show");
    }
    return c.json({ ok: true });
  });

  // ---------- admin: booking rules ----------

  app.get("/admin/booking-settings", requireRole("admin"), async (c) => c.json(await settings(c.env)));

  app.put("/admin/booking-settings", requireRole("admin"), async (c) => {
    const b = await c.req.json<Partial<Settings>>();
    const rows: [string, string][] = [];
    if (b.clientBooking !== undefined) rows.push(["client_booking", b.clientBooking ? "1" : "0"]);
    const num = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
    if (b.cancelHours !== undefined) { if (!num(b.cancelHours, 0, 72)) return c.json({ error: "invalid_setting" }, 400); rows.push(["cancel_hours", String(b.cancelHours)]); }
    if (b.bookingDays !== undefined) { if (!num(b.bookingDays, 1, 60)) return c.json({ error: "invalid_setting" }, 400); rows.push(["booking_days", String(b.bookingDays)]); }
    if (b.weeklyLimit !== undefined) { if (!num(b.weeklyLimit, 0, 21)) return c.json({ error: "invalid_setting" }, 400); rows.push(["weekly_limit", String(b.weeklyLimit)]); }
    if (b.reminderHours !== undefined) { if (!num(b.reminderHours, 1, 24)) return c.json({ error: "invalid_setting" }, 400); rows.push(["reminder_hours", String(b.reminderHours)]); }
    if (b.waiverText !== undefined) { const t = String(b.waiverText).trim(); if (t.length < 20 || t.length > 3000) return c.json({ error: "invalid_setting" }, 400); rows.push(["waiver_text", t]); }
    if (rows.length) await c.env.DB.batch(rows.map(([k, v]) => c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(k, v)));
    return c.json(await settings(c.env));
  });

  // A class's public name and its spots per platform.
  app.patch("/admin/classes/slot/:id", requireRole("admin"), async (c) => {
    const b = await c.req.json<{ className?: string | null; classTypeId?: string; sourceId?: string | null; platformCaps?: Partial<Record<Via, number | null>> | null }>();
    const current = await c.env.DB.prepare("SELECT class_type_id AS typeId, source_id AS sourceId FROM class_schedule WHERE id = ? AND active = 1").bind(c.req.param("id")).first<{ typeId: string; sourceId: string | null }>();
    if (!current) return c.json({ error: "not_found" }, 404);
    const changingType = b.classTypeId !== undefined || b.className !== undefined;
    const type = changingType ? await resolveClassType(c.env, b.classTypeId, b.className, current.typeId) : null;
    if (changingType && !type) return c.json({ error: "invalid_class_type" }, 400);
    if (!await validClassGroup(c.env, b.sourceId, current.sourceId)) return c.json({ error: "source_not_found" }, 400);
    let caps: string | null | undefined;
    if (b.platformCaps !== undefined) {
      if (b.platformCaps === null) caps = null;
      else {
        const clean: Partial<Record<Via, number>> = {};
        for (const p of PLATFORMS) {
          const v = b.platformCaps[p];
          if (v == null) continue;
          if (!Number.isInteger(v) || v < 0 || v > STUDIO_BEDS) return c.json({ error: "invalid_setting" }, 400);
          clean[p] = v;
        }
        caps = Object.keys(clean).length ? JSON.stringify(clean) : null;
      }
    }
    const res = await c.env.DB.prepare(
      "UPDATE class_schedule SET class_name = CASE WHEN ?1 THEN ?2 ELSE class_name END, platform_caps = CASE WHEN ?3 THEN ?4 ELSE platform_caps END, class_type_id = CASE WHEN ?1 THEN ?6 ELSE class_type_id END, source_id = CASE WHEN ?7 THEN ?8 ELSE source_id END WHERE id = ?5 AND active = 1",
    ).bind(changingType ? 1 : 0, type?.name ?? null, caps !== undefined ? 1 : 0, caps ?? null, c.req.param("id"), type?.id ?? null, b.sourceId !== undefined ? 1 : 0, b.sourceId || null).run();
    return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });
}
