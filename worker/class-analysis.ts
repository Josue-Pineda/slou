import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { STUDIO_BEDS } from "./rules";
import { localToday, offsetHours } from "./util";

// Occupancy and attendance of the studio's classes: how many places each class
// had booked against its capacity, and how many of those people actually came.
//
// What counts (see notas/2026-11-08-analisis-reservas.md):
// - A class is a (date, time) that already started and was either recorded in
//   Clases (teacher_classes, not voided) or had at least one reservation. Classes
//   recorded as cancelled and private classes for a client (source_id) are left
//   out of the rates; cancelled ones are counted apart.
// - A reservation is one person in one class from any channel: SLOU bookings
//   (package, platforms, courtesy) and Fitune bookings, live or imported by CSV.
//   A Fitune booking and its imported visit are the same reservation. The waitlist
//   is not a reservation. Late cancellations count as cancellations.
// - Outcome: attended if anyone marked it (Llegó in SLOU, or attended in Fitune),
//   else cancelled, else no-show; a past booking nobody marked is "pending".
// - Occupancy = active reservations (not cancelled) / (classes × beds).
//   Attendance = attended / (attended + no-shows); pending ones stay out.
// - The head count typed in Clases (teacher_classes.people) is a separate
//   figure, shown next to it; it is never mixed with the per-person outcome.
// - Before the first day with any non-attended outcome only attendances were
//   imported, which would read as 100 %; the window starts at that day.

type Outcome = "attended" | "no_show" | "cancelled" | "pending";
interface ResRow { d: string; t: string | null; st: Outcome; plat: string | null; sid: string | null; pid: string | null; n: number }
interface TcRow { d: string; t: string | null; teacher: string; type: string | null; people: number | null; cancelled: number; client: string | null }
interface SchedRow { id: string; wd: number; t: string; teacher: string; type: string | null; client: string | null; starts: string | null; ends: string | null; active: number }
interface PlanRow { id: string; kind: string; d: string; sid: string | null; t: string | null; teacher: string; type: string | null; client: string | null }

interface Klass { d: string; t: string; wd: number; teacher: string; type: string; res: Record<Outcome, number>; plats: Map<string, Record<Outcome, number>>; counted: number | null }

const WEEKDAY = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const monday = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) - (WEEKDAY(d) - 1) * 86_400_000).toISOString().slice(0, 10);
const PLATFORM: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", courtesy: "Cortesía" };
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
const one = (n: number) => Math.round(n * 10) / 10;
const empty = (): Record<Outcome, number> => ({ attended: 0, no_show: 0, cancelled: 0, pending: 0 });

function row(label: string, list: Klass[], key?: string | number) {
  const r = empty();
  let counted = 0, countedClasses = 0;
  for (const k of list) {
    for (const o of Object.keys(r) as Outcome[]) r[o] += k.res[o];
    if (k.counted != null) { counted += k.counted; countedClasses += 1; }
  }
  const reservations = r.attended + r.no_show + r.pending;
  return {
    label, key: key ?? label, classes: list.length,
    reservations, avgReservations: one(reservations / (list.length || 1)), occupancy: pct(reservations, list.length * STUDIO_BEDS),
    attended: r.attended, avgAttended: one(r.attended / (list.length || 1)), attendance: pct(r.attended, r.attended + r.no_show),
    attendedOccupancy: pct(r.attended, list.length * STUDIO_BEDS),
    noShow: r.no_show, pending: r.pending, cancelled: r.cancelled, cancelRate: pct(r.cancelled, reservations + r.cancelled),
    counted: countedClasses ? counted : null, countedClasses, avgCounted: countedClasses ? one(counted / countedClasses) : null,
  };
}

function group<K extends string | number>(list: Klass[], keyOf: (k: Klass) => K, labelOf: (key: K) => string) {
  const m = new Map<K, Klass[]>();
  for (const k of list) m.set(keyOf(k), [...(m.get(keyOf(k)) ?? []), k]);
  return [...m].map(([key, ks]) => row(labelOf(key), ks, key));
}

export function registerClassAnalysisRoutes(app: Hono<AppEnv>) {
  app.get("/admin/stats/reservations", requireRole("admin"), async (c) => {
    const days = [7, 30, 90].find((n) => String(n) === c.req.query("days")) ?? 30;
    const today = localToday(c.env);
    const nowTime = new Date(Date.now() + offsetHours(c.env) * 3_600_000).toISOString().slice(11, 16);
    const asked = new Date(Date.parse(`${today}T12:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const db = c.env.DB;

    const sinceRow = await db.prepare(
      `SELECT MIN(d) AS d FROM (SELECT MIN(class_date) AS d FROM bookings WHERE status IN ('cancelled', 'late_cancel', 'no_show')
                                UNION ALL SELECT MIN(class_date) FROM client_visits WHERE status IN ('cancelled', 'no_show', 'booked'))`,
    ).first<{ d: string | null }>();
    const since = sinceRow?.d ?? today;
    const from = since > asked ? since : asked;

    // One row per reservation outcome per class. Imported Fitune visits that are
    // also a booking (same external_id) are counted once, from the booking side;
    // SLOU's own mirrors in client_visits are never counted again.
    const [res, tcs, scheds, plans] = await db.batch([
      db.prepare(
        `WITH r AS (
           SELECT b.class_date AS d, b.class_time AS t, b.schedule_id AS sid, b.day_plan_id AS pid,
                  CASE WHEN b.via = 'courtesy' THEN 'courtesy' ELSE COALESCE(b.platform, NULLIF(b.via, 'package')) END AS plat,
                  CASE WHEN b.status = 'attended' OR v.status = 'attended' THEN 'attended'
                       WHEN b.status IN ('cancelled', 'late_cancel') OR v.status = 'cancelled' THEN 'cancelled'
                       WHEN b.status = 'no_show' OR v.status = 'no_show' THEN 'no_show'
                       ELSE 'pending' END AS st
           FROM bookings b
           LEFT JOIN client_visits v ON b.source = 'fitune' AND v.source = 'fitune' AND v.external_id = b.external_id
           WHERE b.status <> 'waitlist' AND b.class_date BETWEEN ?1 AND ?2
           UNION ALL
           SELECT v.class_date, v.class_time, NULL, NULL, v.platform,
                  CASE v.status WHEN 'booked' THEN 'pending' ELSE v.status END
           FROM client_visits v
           WHERE v.source <> 'slou' AND v.class_date BETWEEN ?1 AND ?2
             AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.source = 'fitune' AND b.external_id = v.external_id)
         )
         SELECT d, t, st, plat, MAX(sid) AS sid, MAX(pid) AS pid, COUNT(*) AS n FROM r
         WHERE d < ?2 OR t IS NULL OR t <= ?3 GROUP BY d, t, st, plat`,
      ).bind(from, today, nowTime),
      db.prepare(
        `SELECT k.class_date AS d, k.class_time AS t, t.name AS teacher, k.people, k.cancelled, src.name AS client,
                COALESCE(pt.name, st.name, p.class_name, s.class_name) AS type
         FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
         LEFT JOIN income_sources src ON src.id = k.source_id
         LEFT JOIN class_day_plan p ON p.id = k.day_plan_id LEFT JOIN class_types pt ON pt.id = p.class_type_id
         LEFT JOIN class_schedule s ON s.id = k.schedule_id LEFT JOIN class_types st ON st.id = s.class_type_id
         WHERE k.voided_at IS NULL AND k.class_date BETWEEN ?1 AND ?2`,
      ).bind(from, today),
      db.prepare(
        `SELECT s.id, s.weekday AS wd, s.class_time AS t, t.name AS teacher, COALESCE(ct.name, s.class_name) AS type, src.name AS client,
                s.starts_on AS starts, s.ends_on AS ends, s.active
         FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id
         LEFT JOIN class_types ct ON ct.id = s.class_type_id LEFT JOIN income_sources src ON src.id = s.source_id`,
      ),
      db.prepare(
        `SELECT p.id, p.kind, p.class_date AS d, p.schedule_id AS sid, p.class_time AS t, t.name AS teacher,
                COALESCE(ct.name, p.class_name) AS type, src.name AS client
         FROM class_day_plan p JOIN teachers t ON t.id = p.teacher_id
         LEFT JOIN class_types ct ON ct.id = p.class_type_id LEFT JOIN income_sources src ON src.id = p.source_id
         WHERE p.voided_at IS NULL AND p.class_date BETWEEN ?1 AND ?2`,
      ).bind(from, today),
    ]);

    const schedById = new Map((scheds.results as SchedRow[]).map((s) => [s.id, s]));
    const planList = plans.results as PlanRow[];
    // Who taught a class nobody recorded in Clases: that day's plan, else the timetable.
    const fromTimetable = (d: string, t: string, sid: string | null, pid: string | null) => {
      const plan = planList.find((p) => p.id === pid) ?? planList.find((p) => p.d === d && (p.t === t || (p.sid && schedById.get(p.sid)?.t === t)));
      if (plan) return { teacher: plan.teacher, type: plan.type ?? (plan.sid ? schedById.get(plan.sid)?.type : null) ?? null, client: plan.client };
      const wd = WEEKDAY(d);
      const s = (sid ? schedById.get(sid) : undefined)
        ?? (scheds.results as SchedRow[]).filter((x) => x.wd === wd && x.t === t && (!x.starts || x.starts <= d) && (!x.ends || x.ends >= d))
          .sort((a, b) => b.active - a.active)[0];
      return s ? { teacher: s.teacher, type: s.type, client: s.client } : null;
    };

    const classes = new Map<string, Klass>();
    let cancelledClasses = 0, privateClasses = 0, unscheduled = 0;
    const skip = new Set<string>();
    const started = (d: string, t: string | null) => d < today || (t != null && t <= nowTime);
    for (const k of tcs.results as TcRow[]) {
      if (!k.t || !started(k.d, k.t)) continue;
      const key = `${k.d} ${k.t}`;
      if (classes.has(key) || skip.has(key)) continue;
      if (k.cancelled) { cancelledClasses += 1; skip.add(key); continue; }
      if (k.client) { privateClasses += 1; skip.add(key); continue; }
      classes.set(key, { d: k.d, t: k.t, wd: WEEKDAY(k.d), teacher: k.teacher, type: k.type ?? "Sin tipo", res: empty(), plats: new Map(), counted: k.people });
    }
    for (const r of res.results as ResRow[]) {
      if (!r.t) { unscheduled += r.n; continue; }
      const key = `${r.d} ${r.t}`;
      if (skip.has(key)) continue;
      let k = classes.get(key);
      if (!k) {
        const who = fromTimetable(r.d, r.t, r.sid, r.pid);
        if (who?.client) { privateClasses += 1; skip.add(key); continue; }
        k = { d: r.d, t: r.t, wd: WEEKDAY(r.d), teacher: who?.teacher ?? "Sin maestra", type: who?.type ?? "Sin tipo", res: empty(), plats: new Map(), counted: null };
        classes.set(key, k);
      }
      k.res[r.st] += r.n;
      const p = r.plat && PLATFORM[r.plat] ? PLATFORM[r.plat] : "Paquete SLOU";
      const pr = k.plats.get(p) ?? empty();
      pr[r.st] += r.n;
      k.plats.set(p, pr);
    }

    const list = [...classes.values()].sort((a, b) => `${a.d} ${a.t}`.localeCompare(`${b.d} ${b.t}`));
    const WD = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
    const byPlatform = new Map<string, Record<Outcome, number>>();
    for (const k of list) for (const [p, r] of k.plats) {
      const acc = byPlatform.get(p) ?? empty();
      for (const o of Object.keys(r) as Outcome[]) acc[o] += r[o];
      byPlatform.set(p, acc);
    }
    const perClass = list.map((k) => {
      const reservations = k.res.attended + k.res.no_show + k.res.pending;
      return { date: k.d, time: k.t, teacher: k.teacher, type: k.type, reservations, attended: k.res.attended, noShow: k.res.no_show,
        pending: k.res.pending, cancelled: k.res.cancelled, counted: k.counted, occupancy: pct(reservations, STUDIO_BEDS) };
    });

    return c.json({
      days, from, to: today, since, beds: STUDIO_BEDS, limited: since > asked,
      summary: { ...row("Total", list), cancelledClasses, privateClasses, unscheduled },
      byWeek: group(list, (k) => monday(k.d), (m) => m).sort((a, b) => String(a.key).localeCompare(String(b.key))),
      byWeekday: group(list, (k) => k.wd, (wd) => WD[wd]).sort((a, b) => Number(a.key) - Number(b.key)),
      byHour: group(list, (k) => k.t, (t) => t).sort((a, b) => String(a.key).localeCompare(String(b.key))),
      byTeacher: group(list, (k) => k.teacher, (t) => t).sort((a, b) => b.classes - a.classes),
      byType: group(list, (k) => k.type, (t) => t).sort((a, b) => b.classes - a.classes),
      byPlatform: [...byPlatform].map(([label, r]) => ({
        label, reservations: r.attended + r.no_show + r.pending, attended: r.attended, noShow: r.no_show, pending: r.pending, cancelled: r.cancelled,
        attendance: pct(r.attended, r.attended + r.no_show),
      })).sort((a, b) => b.reservations - a.reservations),
      classes: perClass.reverse(),
    });
  });
}
