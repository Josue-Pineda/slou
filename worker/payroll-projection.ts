import { classesBetween } from "./bookings";
import type { Env } from "./env";
import { STUDIO_BEDS } from "./rules";
import { ATTENDANCE_PAY_SQL, weeklyClassPay } from "./teacher-pay";
import { isDate, normalizeTime } from "./util";

type Teacher = { id: string; name: string; active: number; scheme: string; rateCents: number | null };
type Recorded = { id: string; date: string; time: string | null; teacherId: string; people: number | null; cents: number;
  cancelled: number; name: string; scheduleId: string | null; planId: string | null };
type Extra = { id: string; date: string; teacherId: string; cents: number; name: string };
type Plan = { id: string; date: string; time: string; name: string; teacherId: string | null; people: number };
export type PayrollEdit = { id: string; teacherId: string | null; people: number; date?: string; time?: string };
export type PayrollTeacherQuote = { id: string; name: string; weekCents: number; monthCents: number; inMonth: boolean };
type Item = Omit<Plan, "time" | "people"> & { time: string | null; people: number | null; cents: number;
  state: "planned" | "recorded" | "cancelled" | "extra"; changed?: boolean };

const shift = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const occurrence = (date: string, id: string) => `${date}:${id}`;
const byDay = (a: { date: string; time: string | null }, b: { date: string; time: string | null }) =>
  a.date.localeCompare(b.date) || (a.time ?? "99").localeCompare(b.time ?? "99");

export function isPayrollDate(value: unknown): value is string {
  if (!isDate(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validPayrollEdits(value: unknown, start: string, end: string): value is PayrollEdit[] {
  if (!Array.isArray(value) || value.length > 200) return false;
  if (!value.every((edit) => {
    if (!edit || typeof edit.id !== "string" || edit.id.length > 180 ||
      (edit.teacherId !== null && (typeof edit.teacherId !== "string" || !edit.teacherId || edit.teacherId.length > 160)) ||
      !Number.isInteger(edit.people) || edit.people < 0 || edit.people > STUDIO_BEDS) return false;
    if (edit.date === undefined && edit.time === undefined) {
      const date = edit.id.slice(0, 10);
      return isPayrollDate(date) && date >= start && date <= end && edit.id[10] === ":" && edit.id.length > 11;
    }
    return isPayrollDate(edit.date) && edit.date >= start && edit.date <= end && typeof edit.time === "string" &&
      normalizeTime(edit.time) === edit.time && !!edit.teacherId && edit.id === `extra:${edit.date}:${edit.time}`;
  })) return false;
  return new Set(value.map((edit) => edit.id)).size === value.length;
}

export const endOfPayrollWeek = (start: string) => shift(start, 6);

function applyEdits(base: Plan[], edits: PayrollEdit[], active: Set<string>, recorded: Recorded[]) {
  const slots = new Map(base.map((p) => [p.id, p]));
  const occupied = new Set([...base, ...recorded].map((p) => occurrence(p.date, p.time ?? "")));
  const skipped: string[] = [];
  for (const edit of edits) {
    if (edit.teacherId !== null && !active.has(edit.teacherId)) { skipped.push(edit.id); continue; }
    const existing = slots.get(edit.id);
    if (existing && edit.date === undefined) {
      slots.set(edit.id, { ...existing, teacherId: edit.teacherId, people: edit.people });
    } else {
      const { date, time } = edit;
      if (!date || !time || occupied.has(occurrence(date, time))) { skipped.push(edit.id); continue; }
      slots.set(edit.id, { id: edit.id, date, time, name: "Clase adicional", teacherId: edit.teacherId, people: edit.people });
      occupied.add(occurrence(date, time));
    }
  }
  return { plans: [...slots.values()].sort(byDay), skipped };
}

async function price(db: D1Database, plans: Plan[], teachers: Map<string, Teacher>, recorded: Recorded[]) {
  const tiered = plans.filter((p) => p.teacherId && teachers.get(p.teacherId)?.scheme === "per_class_tiered");
  const rates = tiered.length ? (await db.prepare(`WITH quoted AS (
      SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.teacherId') AS teacher_id,
             json_extract(value, '$.date') AS day, json_extract(value, '$.people') AS people FROM json_each(?)
    ) SELECT q.id, ${ATTENDANCE_PAY_SQL("q.teacher_id", "q.day", "q.people")} AS cents FROM quoted q`)
    .bind(JSON.stringify(tiered)).all<{ id: string; cents: number }>()).results : [];
  const byId = new Map(rates.map((r) => [r.id, r.cents]));
  const earned = new Set(recorded.filter((r) => r.cents > 0).map((r) => r.teacherId));
  return plans.map((p): Item => {
    const teacher = p.teacherId ? teachers.get(p.teacherId) : undefined;
    let cents = byId.get(p.id) ?? 0;
    if (teacher?.scheme === "per_class_flat") cents = teacher.rateCents ?? 0;
    if (teacher?.scheme === "weekly_fixed") {
      cents = weeklyClassPay(teacher.rateCents, earned.has(teacher.id));
      if (cents > 0) earned.add(teacher.id);
    }
    return { ...p, cents, state: "planned" };
  });
}

function totals(items: Item[], month: string) {
  const sums = { weekCents: 0, monthCents: 0, recordedCents: 0, monthRecordedCents: 0 };
  for (const item of items) {
    sums.weekCents += item.cents;
    const inMonth = item.date.startsWith(month);
    if (inMonth) sums.monthCents += item.cents;
    if (item.state !== "planned") {
      sums.recordedCents += item.cents;
      if (inMonth) sums.monthRecordedCents += item.cents;
    }
  }
  return sums;
}

function totalsByTeacher(items: Item[], month: string, teachers: Map<string, Teacher>): PayrollTeacherQuote[] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    if (!item.teacherId) continue;
    const group = groups.get(item.teacherId);
    if (group) group.push(item);
    else groups.set(item.teacherId, [item]);
  }
  return Array.from(groups, ([id, group]) => {
    const { weekCents, monthCents } = totals(group, month);
    return { id, name: teachers.get(id)?.name ?? "Maestra", weekCents, monthCents, inMonth: group.some((item) => item.date.startsWith(month)) };
  });
}

async function loadWeek(env: Env, start: string, end: string) {
  const db = env.DB;
  const [schedule, [teacherRows, classRows, attendanceRows, extraRows]] = await Promise.all([
    classesBetween(env, start, end),
    db.batch([
      db.prepare("SELECT id, name, active, pay_scheme AS scheme, rate_cents AS rateCents FROM teachers ORDER BY name"),
      db.prepare(`SELECT k.id, k.class_date AS date, k.class_time AS time, k.teacher_id AS teacherId, k.people,
        k.pay_cents AS cents, k.cancelled, COALESCE(s.class_name, p.class_name, 'Clase') AS name,
        k.schedule_id AS scheduleId, k.day_plan_id AS planId
        FROM teacher_classes k LEFT JOIN class_schedule s ON s.id = k.schedule_id
        LEFT JOIN class_day_plan p ON p.id = k.day_plan_id
        WHERE k.voided_at IS NULL AND k.class_date BETWEEN ? AND ?`).bind(start, end),
      db.prepare(`SELECT class_date AS date, class_time AS time, COUNT(*) AS people FROM bookings
        WHERE class_date BETWEEN ? AND ? AND status IN ('booked', 'attended') GROUP BY class_date, class_time`).bind(start, end),
      db.prepare(`SELECT id, extra_date AS date, teacher_id AS teacherId, amount_cents AS cents, concept AS name
        FROM teacher_extras WHERE voided_at IS NULL AND extra_date BETWEEN ? AND ?`).bind(start, end),
    ]),
  ]);
  const recorded = classRows.results as Recorded[];
  const teachers = new Map((teacherRows.results as Teacher[]).map((t) => [t.id, t]));
  const active = new Set([...teachers.values()].filter((t) => t.active).map((t) => t.id));
  const done = new Set(recorded.flatMap((r) => [r.scheduleId ?? r.planId, r.time].filter(Boolean).map((id) => occurrence(r.date, id!))));
  const bookings = new Map((attendanceRows.results as { date: string; time: string; people: number }[])
    .map((b) => [occurrence(b.date, b.time), Math.min(STUDIO_BEDS, b.people)]));
  const base = schedule.filter((p) => !done.has(occurrence(p.date, p.scheduleId ?? p.planId ?? p.time)) && !done.has(occurrence(p.date, p.time)))
    .map((p): Plan => ({ id: occurrence(p.date, p.scheduleId ?? p.planId ?? p.time), date: p.date, time: p.time, name: p.name,
      teacherId: p.teacherId, people: bookings.get(occurrence(p.date, p.time)) ?? 0 })).sort(byDay);
  const actual: Item[] = [
    ...recorded.map((r): Item => ({ id: r.id, date: r.date, time: r.time, teacherId: r.teacherId, people: r.people,
      name: r.name, cents: r.cents, state: r.cancelled ? "cancelled" : "recorded" })),
    ...(extraRows.results as Extra[]).map((x): Item => ({ ...x, time: null, people: null, state: "extra" })),
  ];
  const original = await price(db, base, teachers, recorded);
  return { base, active, recorded, teachers, original, actual };
}

type WeekInput = Awaited<ReturnType<typeof loadWeek>>;
async function quoteEdits(db: D1Database, input: WeekInput, edits: PayrollEdit[], allowStale: boolean) {
  const { plans, skipped } = applyEdits(input.base, edits, input.active, input.recorded);
  if (skipped.length && !allowStale) return null;
  const quoted = edits.length > skipped.length ? await price(db, plans, input.teachers, input.recorded) : input.original;
  const skippedIds = new Set(skipped);
  const changed = new Set(edits.filter((edit) => !skippedIds.has(edit.id)).map((edit) => edit.id));
  return { items: [...input.actual, ...quoted.map((item) => ({ ...item, changed: changed.has(item.id) }))], skipped };
}

export async function payrollProjection(env: Env, month: string, start: string, end: string, changes?: string, allowStale = false) {
  let edits: unknown;
  try { edits = changes ? JSON.parse(changes) : []; } catch { return null; }
  if (!validPayrollEdits(edits, start, end)) return null;
  const input = await loadWeek(env, start, end);
  const result = await quoteEdits(env.DB, input, edits, allowStale);
  if (!result) return null;
  const { items, skipped } = result;
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i));
  items.sort(byDay);
  return {
    month, start, end, beds: STUDIO_BEDS, baseline: totals([...input.actual, ...input.original], month), totals: totals(items, month), skipped,
    teachers: [...input.teachers.values()].filter((t) => t.active || items.some((i) => i.teacherId === t.id)),
    days: days.map((date) => ({ date, items: items.filter((p) => p.date === date) })),
  };
}

export async function comparePayrollScenarios(env: Env, month: string, start: string, end: string,
  scenarios: { id: string; name: string; version: number; edits: PayrollEdit[] }[]) {
  const input = await loadWeek(env, start, end);
  const baseline = totals([...input.actual, ...input.original], month);
  const rows = [];
  for (const { edits, ...scenario } of scenarios) {
    const result = await quoteEdits(env.DB, input, edits, true);
    if (result) rows.push({
      ...scenario, totals: totals(result.items, month), skipped: result.skipped.length,
      teachers: totalsByTeacher(result.items, month, input.teachers),
    });
  }
  return { start, baseline, scenarios: rows };
}
