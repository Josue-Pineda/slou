import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { extensionAuth } from "./messages";
import { staffSlotOn } from "./home";
import { isDate, normalizeTime } from "./util";

const KEY = "fitune_calendar_review";
const DAY = 86_400_000;

interface FituneEvent {
  id: string;
  date: string;
  time: string;
  name: string | null;
  teacher: string | null;
  cancelled: boolean;
}
interface Snapshot { at: string; from: string; to: string; events: FituneEvent[] }
interface LocalClass {
  date: string;
  time: string;
  name: string | null;
  regularTeacher: string | null;
  teacher: string;
  source: "timetable" | "coverage" | "recorded" | "cancelled" | "extra";
}
type Difference = "teacher" | "regular_teacher" | "name" | "moved" | "cancelled" | "fitune_only" | "slou_only" | "ambiguous";
export interface CalendarReview {
  at: string;
  from: string;
  to: string;
  compared: number;
  rows: {
    date: string;
    time: string;
    local: LocalClass[];
    fitune: (FituneEvent & { movedFrom: string | null })[];
    differences: Difference[];
  }[];
}

const stamp = (date: string) => Date.parse(`${date}T00:00:00Z`);
const validDate = (date: unknown): date is string => isDate(date) && Number.isFinite(stamp(date))
  && new Date(stamp(date)).toISOString().slice(0, 10) === date;
const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 120) || null : null;
const minute = (event: { date: string; time: string }) => `${event.date} ${event.time}`;

function snapshot(input: unknown): Snapshot | null {
  if (!input || typeof input !== "object") return null;
  const { from, to, events } = input as Record<string, unknown>;
  if (!validDate(from) || !validDate(to) || to < from || stamp(to) - stamp(from) > 13 * DAY
      || !Array.isArray(events) || events.length > 400) return null;
  const normalized: FituneEvent[] = [];
  const ids = new Set<string>();
  for (const event of events) {
    if (!event || typeof event !== "object") return null;
    const { id, date, time, cancelled, name, teacher } = event as Record<string, unknown>;
    const when = normalizeTime(time);
    if (typeof id !== "string" || !/^\d{1,24}$/.test(id) || ids.has(id) || !validDate(date)
        || date < from || date > to || when !== time || !when || typeof cancelled !== "boolean") return null;
    ids.add(id);
    normalized.push({ id, date, time: when, cancelled, name: text(name), teacher: text(teacher) });
  }
  normalized.sort((a, b) => a.id.localeCompare(b.id, "en"));
  return { at: now(), from, to, events: normalized };
}

// Only the local roster decides who is titular, covered the class or taught it.
async function localClasses(db: D1Database, { from, to }: Snapshot) {
  const { results } = await db.prepare(`
    WITH RECURSIVE days(day) AS (
      SELECT ?1 UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < ?2
    )
    SELECT d.day AS date, s.class_time AS time, s.class_name AS name, t.name AS regularTeacher,
           CASE WHEN k.cancelled = 1 THEN COALESCE(ot.name, t.name) ELSE COALESCE(kt.name, ot.name, t.name) END AS teacher,
           CASE WHEN k.cancelled = 1 THEN 'cancelled' WHEN k.id IS NOT NULL THEN 'recorded'
                WHEN o.id IS NOT NULL THEN 'coverage' ELSE 'timetable' END AS source
    FROM days d JOIN class_schedule s ON s.weekday = CAST(strftime('%w', d.day, '-1 day') AS INTEGER) + 1
    JOIN teachers t ON t.id = s.teacher_id
    LEFT JOIN class_day_plan o ON o.schedule_id = s.id AND o.class_date = d.day AND o.kind = 'override' AND o.voided_at IS NULL
    LEFT JOIN teachers ot ON ot.id = o.teacher_id
    LEFT JOIN teacher_classes k ON k.schedule_id = s.id AND k.class_date = d.day AND k.voided_at IS NULL
    LEFT JOIN teachers kt ON kt.id = k.teacher_id
    WHERE ${staffSlotOn("d.day", "CAST(strftime('%w', d.day, '-1 day') AS INTEGER) + 1")}
    UNION ALL
    SELECT p.class_date, p.class_time, p.class_name, t.name,
           CASE WHEN k.cancelled = 1 THEN t.name ELSE COALESCE(kt.name, t.name) END,
           CASE WHEN k.cancelled = 1 THEN 'cancelled' WHEN k.id IS NOT NULL THEN 'recorded' ELSE 'extra' END
    FROM class_day_plan p JOIN teachers t ON t.id = p.teacher_id
    LEFT JOIN teacher_classes k ON k.day_plan_id = p.id AND k.voided_at IS NULL
    LEFT JOIN teachers kt ON kt.id = k.teacher_id
    WHERE p.kind = 'extra' AND p.voided_at IS NULL AND p.class_date BETWEEN ?1 AND ?2 AND p.class_time IS NOT NULL
    UNION ALL
    SELECT k.class_date, k.class_time, NULL, NULL, t.name, CASE WHEN k.cancelled = 1 THEN 'cancelled' ELSE 'recorded' END
    FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
    WHERE k.schedule_id IS NULL AND k.day_plan_id IS NULL AND k.voided_at IS NULL AND k.class_time IS NOT NULL
      AND k.class_date BETWEEN ?1 AND ?2
  `).bind(from, to).all<LocalClass>();
  return results;
}

const fold = (s: string | null) => s?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
function sameTeacher(a: string, b: string | null) {
  const left = fold(a);
  const right = fold(b);
  return left === right || (left === "jess" && right === "jessica") || (left === "fer" && right === "fernando");
}

function review(latest: Snapshot, previous: Snapshot | null, local: LocalClass[]): CalendarReview {
  const prior = new Map(previous?.events.filter((event) => !event.cancelled).map((event) => [event.id, minute(event)]));
  const rows = new Map<string, CalendarReview["rows"][number]>();
  const at = (item: { date: string; time: string }) => {
    const key = minute(item);
    let row = rows.get(key);
    if (!row) {
      row = { date: item.date, time: item.time, local: [], fitune: [], differences: [] };
      rows.set(key, row);
    }
    return row;
  };
  for (const item of local) at(item).local.push(item);
  for (const event of latest.events) {
    const before = prior.get(event.id);
    at(event).fitune.push({ ...event, movedFrom: !event.cancelled && before && before !== minute(event) ? before : null });
  }
  const differences = Array.from(rows.values()).filter((row) => {
    const active = row.fitune.filter((event) => !event.cancelled);
    const [a] = row.local, [b] = active;
    if (row.local.length > 1 || active.length > 1) row.differences.push("ambiguous");
    if (row.fitune.some((event) => event.movedFrom)) row.differences.push("moved");
    if (row.fitune.some((event) => event.cancelled) || row.local.some((item) => item.source === "cancelled")) row.differences.push("cancelled");
    if (!a && b) row.differences.push("fitune_only");
    if (a && !row.fitune.length) row.differences.push("slou_only");
    if (a && b && row.local.length === 1 && active.length === 1) {
      if (!sameTeacher(a.teacher, b.teacher)) row.differences.push("teacher");
      else if (a.regularTeacher && !sameTeacher(a.regularTeacher, b.teacher)) row.differences.push("regular_teacher");
      if (a.name && b.name && fold(a.name) !== fold(b.name)) row.differences.push("name");
    }
    return row.differences.length;
  });
  return {
    at: latest.at, from: latest.from, to: latest.to, compared: rows.size,
    rows: differences.sort((a, b) => minute(a).localeCompare(minute(b))),
  };
}

export function registerFituneCalendarRoutes(app: Hono<AppEnv>) {
  app.post("/fitune/calendar-review", async (c) => {
    const denied = await extensionAuth(c);
    if (denied) return denied;
    const next = snapshot(await c.req.json().catch(() => null));
    if (!next) return c.json({ error: "invalid_calendar_snapshot" }, 400);

    // A read-only rehearsal stores two snapshots independently of the booking
    // import. No path in this feature changes the timetable, attendance or pay.
    await c.env.DB.prepare(`
      INSERT INTO studio_settings (key, value) VALUES (?1, json_object('latest', json(?2), 'previous', NULL))
      ON CONFLICT(key) DO UPDATE SET value = json_object('latest', json(?2), 'previous',
        CASE WHEN json_extract(value, '$.latest.from') = json_extract(?2, '$.from')
          AND json_extract(value, '$.latest.to') = json_extract(?2, '$.to')
          AND json_extract(value, '$.latest.events') = json_extract(?2, '$.events')
        THEN json_extract(value, '$.previous') ELSE json_extract(value, '$.latest') END)
    `).bind(KEY, JSON.stringify(next)).run();
    return c.json({ at: next.at, from: next.from, to: next.to, events: next.events.length });
  });

  app.get("/admin/fitune/calendar-review", requireRole("admin"), async (c) => {
    const row = await c.env.DB.prepare("SELECT value FROM studio_settings WHERE key = ?").bind(KEY).first<{ value: string }>();
    if (!row) return c.json({ review: null });
    const { latest, previous } = JSON.parse(row.value) as { latest: Snapshot; previous: Snapshot | null };
    return c.json({ review: review(latest, previous, await localClasses(c.env.DB, latest)) });
  });
}
