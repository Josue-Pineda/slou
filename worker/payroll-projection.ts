import type { Env } from "./env";
import { STUDIO_BEDS } from "./rules";
import { ATTENDANCE_PAY_SQL, weeklyClassPay } from "./teacher-pay";
import { isDate, normalizeTime } from "./util";

export type PayTier = { minPeople: number; rateCents: number };
export type PayScheme = "per_class_tiered" | "per_class_flat" | "weekly_fixed";

type TeacherRow = { id: string; name: string; active: number; scheme: PayScheme; rateCents: number | null };
export type ProjectionTeacher = TeacherRow & {
  realScheme: PayScheme;
  realRateCents: number | null;
  tiers: PayTier[];
  realTiers: PayTier[];
  simulatedPay: boolean;
};

type Plan = {
  id: string;
  date: string;
  time: string;
  name: string;
  teacherId: string | null;
  people: number;
  peopleCustom?: boolean;
  movedFrom?: { date: string; time: string };
};

export type PayrollEdit = {
  id: string;
  teacherId: string | null;
  people?: number | null;
  date?: string;
  time?: string;
};

export type PayrollRateOverride = {
  teacherId: string;
  scheme: PayScheme;
  rateCents: number | null;
  tiers?: PayTier[] | null;
};

export type PayrollTeacherQuote = { id: string; name: string; weekCents: number; monthCents: number; inMonth: boolean };

type Item = Plan & {
  cents: number;
  state: "planned";
  changed?: boolean;
};

const TIMETABLE_DISPLAY_HOURS = "timetable_display_hours";
const MAX_RATE_CENTS = 50_000_000;
const shift = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (date: string) => ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const occurrence = (date: string, id: string) => `${date}:${id}`;
const byDay = (a: { date: string; time: string; name: string }, b: { date: string; time: string; name: string }) =>
  a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.name.localeCompare(b.name, "es");

export function isPayrollDate(value: unknown): value is string {
  if (!isDate(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validDefaultPeople(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= STUDIO_BEDS;
}

export function parseDefaultPeople(raw?: string | null): number | null {
  if (raw === undefined || raw === null || raw === "") return STUDIO_BEDS;
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return validDefaultPeople(parsed) ? parsed : null;
}

function validTiers(value: unknown): value is PayTier[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > STUDIO_BEDS + 1) return false;
  const seen = new Set<number>();
  for (const tier of value) {
    if (!tier || typeof tier !== "object") return false;
    const { minPeople, rateCents } = tier as Partial<PayTier>;
    if (!Number.isInteger(minPeople) || minPeople! < 0 || minPeople! > STUDIO_BEDS) return false;
    if (!Number.isInteger(rateCents) || rateCents! < 0 || rateCents! > MAX_RATE_CENTS) return false;
    if (seen.has(minPeople!)) return false;
    seen.add(minPeople!);
  }
  return seen.has(0);
}

export function validPayrollRates(value: unknown): value is PayrollRateOverride[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return false;
    const { teacherId, scheme, rateCents, tiers } = entry as Partial<PayrollRateOverride>;
    if (typeof teacherId !== "string" || !teacherId || teacherId.length > 160 || seen.has(teacherId)) return false;
    seen.add(teacherId);
    if (scheme !== "per_class_tiered" && scheme !== "per_class_flat" && scheme !== "weekly_fixed") return false;
    if (scheme === "per_class_tiered") {
      if (rateCents !== null && rateCents !== undefined) return false;
      if (tiers !== null && tiers !== undefined && !validTiers(tiers)) return false;
    } else {
      if (!Number.isInteger(rateCents) || rateCents! < 0 || rateCents! > MAX_RATE_CENTS) return false;
      if (tiers !== null && tiers !== undefined) return false;
    }
  }
  return true;
}

export function validPayrollEdits(value: unknown, start: string, end: string): value is PayrollEdit[] {
  if (!Array.isArray(value) || value.length > 200) return false;
  if (!value.every((edit) => {
    if (!edit || typeof edit !== "object") return false;
    if (typeof edit.id !== "string" || edit.id.length > 180) return false;
    if (edit.teacherId !== null && (typeof edit.teacherId !== "string" || !edit.teacherId || edit.teacherId.length > 160)) return false;
    if (edit.people !== null && edit.people !== undefined && !validDefaultPeople(edit.people)) return false;
    if (edit.id.startsWith("extra:")) {
      return isPayrollDate(edit.date) && edit.date >= start && edit.date <= end && typeof edit.time === "string" &&
        normalizeTime(edit.time) === edit.time && !!edit.teacherId && edit.id === `extra:${edit.date}:${edit.time}`;
    }
    const idDate = edit.id.slice(0, 10);
    if (!isPayrollDate(idDate) || idDate < start || idDate > end || edit.id[10] !== ":" || edit.id.length <= 11) return false;
    if (edit.date === undefined && edit.time === undefined) return true;
    return isPayrollDate(edit.date) && edit.date >= start && edit.date <= end && typeof edit.time === "string" &&
      normalizeTime(edit.time) === edit.time && !!edit.teacherId;
  })) return false;
  return new Set(value.map((edit) => edit.id)).size === value.length;
}

export const endOfPayrollWeek = (start: string) => shift(start, 6);

function applyEdits(base: Plan[], edits: PayrollEdit[], active: Set<string>, defaultPeople: number) {
  const slots = new Map(base.map((p) => [p.id, { ...p, people: defaultPeople, peopleCustom: false }]));
  const skipped: string[] = [];
  const validExisting: PayrollEdit[] = [];
  const validExtras: PayrollEdit[] = [];
  const freeingIds = new Set<string>();

  for (const edit of edits) {
    if (edit.teacherId !== null && !active.has(edit.teacherId)) {
      skipped.push(edit.id);
      continue;
    }
    if (edit.id.startsWith("extra:")) {
      validExtras.push(edit);
      continue;
    }
    const existing = slots.get(edit.id);
    if (!existing) {
      skipped.push(edit.id);
      continue;
    }
    validExisting.push(edit);
    if (edit.teacherId === null || (edit.date && edit.time && (edit.date !== existing.date || edit.time !== existing.time))) {
      freeingIds.add(edit.id);
    }
  }

  // Slots that stay in place hold their cells; removed and moved slots release
  // theirs first so swaps and replacements in the same week succeed freely.
  const occupied = new Map<string, string>();
  for (const p of base) {
    if (!freeingIds.has(p.id)) occupied.set(occurrence(p.date, p.time), p.id);
  }

  for (const edit of validExisting) {
    const existing = slots.get(edit.id)!;
    const hasCustomPeople = edit.people !== null && edit.people !== undefined;
    const nextPeople = hasCustomPeople ? edit.people! : defaultPeople;
    if (edit.teacherId === null) {
      slots.set(edit.id, { ...existing, teacherId: null, people: 0, peopleCustom: false });
      continue;
    }
    if (edit.date && edit.time && (edit.date !== existing.date || edit.time !== existing.time)) {
      const target = occurrence(edit.date, edit.time);
      if (occupied.has(target)) {
        skipped.push(edit.id);
        const origKey = occurrence(existing.date, existing.time);
        if (!occupied.has(origKey)) occupied.set(origKey, existing.id);
        continue;
      }
      occupied.set(target, existing.id);
      slots.set(edit.id, {
        ...existing,
        date: edit.date,
        time: edit.time,
        teacherId: edit.teacherId,
        people: nextPeople,
        peopleCustom: hasCustomPeople,
        movedFrom: { date: existing.date, time: existing.time },
      });
      continue;
    }
    slots.set(edit.id, {
      ...existing,
      teacherId: edit.teacherId,
      people: nextPeople,
      peopleCustom: hasCustomPeople,
    });
  }

  for (const edit of validExtras) {
    const date = edit.date!, time = edit.time!;
    const target = occurrence(date, time);
    if (occupied.has(target)) {
      skipped.push(edit.id);
      continue;
    }
    const hasCustomPeople = edit.people !== null && edit.people !== undefined;
    occupied.set(target, edit.id);
    slots.set(edit.id, {
      id: edit.id,
      date,
      time,
      name: "Clase simulada",
      teacherId: edit.teacherId,
      people: hasCustomPeople ? edit.people! : defaultPeople,
      peopleCustom: hasCustomPeople,
    });
  }

  return { plans: [...slots.values()].sort(byDay), skipped };
}

function tierRate(tiers: PayTier[], people: number) {
  const sorted = [...tiers].sort((a, b) => b.minPeople - a.minPeople);
  return sorted.find((t) => t.minPeople <= people)?.rateCents ?? 0;
}

function applyRateOverrides(
  teachers: Map<string, TeacherRow>,
  teacherTiers: Map<string, PayTier[]>,
  generalTiers: PayTier[],
  overrides: PayrollRateOverride[],
) {
  const byTeacher = new Map(overrides.map((o) => [o.teacherId, o]));
  const effective = new Map<string, ProjectionTeacher & { customTiers?: PayTier[] | null }>();
  for (const [id, t] of teachers) {
    const realTiers = teacherTiers.get(id) ?? generalTiers;
    const override = t.active ? byTeacher.get(id) : undefined;
    const scheme = override ? override.scheme : t.scheme;
    const rateCents = override ? (override.scheme === "per_class_tiered" ? null : override.rateCents) : t.rateCents;
    const tiers = override && override.scheme === "per_class_tiered" && override.tiers
      ? [...override.tiers].sort((a, b) => a.minPeople - b.minPeople)
      : realTiers;
    effective.set(id, {
      ...t,
      scheme,
      rateCents,
      realScheme: t.scheme,
      realRateCents: t.rateCents,
      tiers,
      realTiers,
      simulatedPay: !!override,
      customTiers: override?.scheme === "per_class_tiered" ? (override.tiers ?? null) : null,
    });
  }
  return effective;
}

async function price(
  db: D1Database,
  plans: Plan[],
  teachers: Map<string, ProjectionTeacher & { customTiers?: PayTier[] | null }>,
) {
  const sqlTiered = plans.filter((p) => {
    if (!p.teacherId) return false;
    const t = teachers.get(p.teacherId);
    return t?.scheme === "per_class_tiered" && !t.customTiers;
  });
  const rates = sqlTiered.length ? (await db.prepare(`WITH quoted AS (
      SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.teacherId') AS teacher_id,
             json_extract(value, '$.date') AS day, json_extract(value, '$.people') AS people FROM json_each(?)
    ) SELECT q.id, ${ATTENDANCE_PAY_SQL("q.teacher_id", "q.day", "q.people")} AS cents FROM quoted q`)
    .bind(JSON.stringify(sqlTiered)).all<{ id: string; cents: number }>()).results : [];
  const byId = new Map(rates.map((r) => [r.id, r.cents]));
  const earned = new Set<string>();
  return plans.map((p): Item => {
    if (!p.teacherId) return { ...p, cents: 0, state: "planned" };
    const teacher = teachers.get(p.teacherId);
    let cents = 0;
    if (teacher?.scheme === "per_class_flat") {
      cents = teacher.rateCents ?? 0;
    } else if (teacher?.scheme === "weekly_fixed") {
      cents = weeklyClassPay(teacher.rateCents, earned.has(teacher.id));
      if (cents > 0) earned.add(teacher.id);
    } else if (teacher?.scheme === "per_class_tiered") {
      cents = teacher.customTiers ? tierRate(teacher.customTiers, p.people) : (byId.get(p.id) ?? 0);
    }
    return { ...p, cents, state: "planned" };
  });
}

function totals(items: Item[], month: string) {
  const sums = { weekCents: 0, monthCents: 0, recordedCents: 0, monthRecordedCents: 0 };
  for (const item of items) {
    sums.weekCents += item.cents;
    if (item.date.startsWith(month)) sums.monthCents += item.cents;
  }
  return sums;
}

function totalsByTeacher(items: Item[], month: string, teachers: Map<string, TeacherRow>): PayrollTeacherQuote[] {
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

// Loads the pure planned timetable for a Mon–Sun week, completely independent
// of recorded classes (teacher_classes), actual attendance, or manual extras.
async function loadWeek(env: Env, start: string, end: string, defaultPeople: number) {
  const db = env.DB;
  const dates: string[] = [];
  for (let d = start; d <= end; d = shift(d, 1)) dates.push(d);

  const scheduleQueries = dates.flatMap((d) => [
    db.prepare(
      `SELECT ?1 AS date, s.class_time AS time,
              COALESCE(s.class_name, (SELECT name FROM class_types WHERE id = 'class-default'), 'Reformer') AS name,
              COALESCE(o.teacher_id, s.teacher_id) AS teacherId, s.id AS scheduleId, NULL AS planId
       FROM class_schedule s
       JOIN teachers t ON t.id = s.teacher_id
       LEFT JOIN class_day_plan o ON o.schedule_id = s.id AND o.class_date = ?1 AND o.kind = 'override' AND o.voided_at IS NULL
       LEFT JOIN teachers ot ON ot.id = o.teacher_id
       WHERE s.active = 1 AND s.weekday = ?2
         AND (s.starts_on IS NULL OR s.starts_on <= ?1)
         AND (s.ends_on IS NULL OR s.ends_on >= ?1)
         AND COALESCE(ot.active, t.active) = 1`,
    ).bind(d, weekdayOf(d)),
    db.prepare(
      `SELECT p.class_date AS date, p.class_time AS time,
              COALESCE(p.class_name, (SELECT name FROM class_types WHERE id = 'class-default'), 'Reformer') AS name,
              p.teacher_id AS teacherId, NULL AS scheduleId, p.id AS planId
       FROM class_day_plan p
       JOIN teachers t ON t.id = p.teacher_id
       WHERE p.class_date = ?1 AND p.kind = 'extra' AND p.voided_at IS NULL
         AND p.class_time IS NOT NULL AND t.active = 1`,
    ).bind(d),
  ]);

  const batchResults = await db.batch([
    ...scheduleQueries,
    db.prepare("SELECT id, name, active, pay_scheme AS scheme, rate_cents AS rateCents FROM teachers ORDER BY name"),
    db.prepare("SELECT min_people AS minPeople, rate_cents AS rateCents FROM pay_tiers ORDER BY min_people"),
    db.prepare("SELECT teacher_id AS teacherId, tiers_json AS tiersJson FROM teacher_pay_rules WHERE starts_on <= ? ORDER BY teacher_id, starts_on DESC").bind(end),
    db.prepare("SELECT value FROM studio_settings WHERE key = ?").bind(TIMETABLE_DISPLAY_HOURS),
  ]);

  const scheduleCount = scheduleQueries.length;
  const scheduleRows = batchResults.slice(0, scheduleCount).flatMap((r) =>
    r.results as { date: string; time: string; name: string; teacherId: string; scheduleId: string | null; planId: string | null }[],
  );
  const teacherRows = batchResults[scheduleCount].results as TeacherRow[];
  const generalTiers = (batchResults[scheduleCount + 1].results as PayTier[]).sort((a, b) => a.minPeople - b.minPeople);
  const ruleRows = batchResults[scheduleCount + 2].results as { teacherId: string; tiersJson: string | null }[];
  const displayRow = batchResults[scheduleCount + 3].results[0] as { value: string } | undefined;

  const displayHours = (() => {
    try { return displayRow ? JSON.parse(displayRow.value) as string[] : []; } catch { return []; }
  })();

  const teacherTiers = new Map<string, PayTier[]>();
  for (const row of ruleRows) {
    if (teacherTiers.has(row.teacherId)) continue;
    if (!row.tiersJson) {
      // Explicit return to general table.
      teacherTiers.set(row.teacherId, generalTiers);
      continue;
    }
    try {
      const parsed = JSON.parse(row.tiersJson) as PayTier[];
      if (Array.isArray(parsed) && parsed.length) {
        teacherTiers.set(row.teacherId, [...parsed].sort((a, b) => a.minPeople - b.minPeople));
      }
    } catch { /* fall back to generalTiers */ }
  }

  const teachers = new Map(teacherRows.map((t) => [t.id, t]));
  const active = new Set(teacherRows.filter((t) => t.active).map((t) => t.id));
  const base: Plan[] = scheduleRows.map((p) => ({
    id: occurrence(p.date, p.scheduleId ?? p.planId ?? p.time),
    date: p.date,
    time: p.time,
    name: p.name,
    teacherId: p.teacherId,
    people: defaultPeople,
    peopleCustom: false,
  })).sort(byDay);

  const baseTeachers = applyRateOverrides(teachers, teacherTiers, generalTiers, []);
  const original = await price(db, base, baseTeachers);
  return { base, active, teachers, teacherTiers, generalTiers, displayHours, original, defaultPeople };
}

type WeekInput = Awaited<ReturnType<typeof loadWeek>>;
async function quoteEdits(
  db: D1Database,
  input: WeekInput,
  edits: PayrollEdit[],
  rates: PayrollRateOverride[],
  allowStale: boolean,
  defaultPeople: number,
) {
  const { plans, skipped } = applyEdits(input.base, edits, input.active, defaultPeople);
  if (skipped.length && !allowStale) return null;
  const effectiveTeachers = applyRateOverrides(input.teachers, input.teacherTiers, input.generalTiers, rates);
  const needsReprice = edits.length > skipped.length || rates.length > 0 || defaultPeople !== input.defaultPeople;
  const quoted = needsReprice ? await price(db, plans, effectiveTeachers) : input.original;
  const skippedIds = new Set(skipped);
  const changed = new Set(edits.filter((edit) => !skippedIds.has(edit.id)).map((edit) => edit.id));
  return {
    items: quoted.map((item) => ({ ...item, changed: changed.has(item.id) })),
    skipped,
    effectiveTeachers,
  };
}

export async function payrollProjection(
  env: Env,
  month: string,
  start: string,
  end: string,
  changes?: string,
  allowStale = false,
  ratesRaw?: string,
  defaultPeopleRaw?: string,
) {
  let edits: unknown;
  let rates: unknown;
  try { edits = changes ? JSON.parse(changes) : []; } catch { return null; }
  try { rates = ratesRaw ? JSON.parse(ratesRaw) : []; } catch { return null; }
  const defaultPeople = parseDefaultPeople(defaultPeopleRaw);
  if (defaultPeople === null || !validPayrollEdits(edits, start, end) || !validPayrollRates(rates)) return null;

  const input = await loadWeek(env, start, end, defaultPeople);
  const result = await quoteEdits(env.DB, input, edits, rates, allowStale, defaultPeople);
  if (!result) return null;
  const { items, skipped, effectiveTeachers } = result;
  const days = Array.from({ length: 7 }, (_, i) => shift(start, i));
  items.sort(byDay);

  const visibleTeachers: ProjectionTeacher[] = [...effectiveTeachers.values()]
    .filter((t) => t.active || items.some((i) => i.teacherId === t.id))
    .map(({ customTiers: _customTiers, ...teacher }) => teacher);

  return {
    month,
    start,
    end,
    beds: STUDIO_BEDS,
    defaultPeople,
    displayHours: input.displayHours,
    generalTiers: input.generalTiers,
    baseline: totals(input.original, month),
    totals: totals(items, month),
    skipped,
    teachers: visibleTeachers,
    days: days.map((date) => ({ date, items: items.filter((p) => p.date === date) })),
  };
}

export async function comparePayrollScenarios(
  env: Env,
  month: string,
  start: string,
  end: string,
  scenarios: { id: string; name: string; version: number; edits: PayrollEdit[]; rates?: PayrollRateOverride[]; defaultPeople?: number }[],
  fallbackPeople = STUDIO_BEDS,
) {
  const input = await loadWeek(env, start, end, fallbackPeople);
  const baseline = totals(input.original, month);
  const rows = [];
  for (const { edits, rates = [], defaultPeople, ...scenario } of scenarios) {
    const people = defaultPeople !== undefined && validDefaultPeople(defaultPeople) ? defaultPeople : fallbackPeople;
    const cleanRates = validPayrollRates(rates) ? rates : [];
    const result = await quoteEdits(env.DB, input, edits, cleanRates, true, people);
    if (result) rows.push({
      ...scenario,
      totals: totals(result.items, month),
      skipped: result.skipped.length,
      teachers: totalsByTeacher(result.items, month, input.teachers),
    });
  }
  return { start, baseline, scenarios: rows };
}
