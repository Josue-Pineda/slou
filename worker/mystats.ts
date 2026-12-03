import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { localToday } from "./util";

// Her own numbers for the app's Inicio: the week streak (weeks in a row with at
// least one class — pilates is not daily, so days would always break), the days
// she has come, this week's days, milestones, weekly goal, and routine helpers.
// Built from client_visits, the same attendance the studio sees in her profile.

export const MILESTONES = [1, 5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000];
// Milestones surfaced to staff/kiosk and proactive push celebrations.
export const CELEBRATED_MILESTONES = [1, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000];
const DAY = 86_400_000;
const DEFAULT_WEEKLY_GOAL = 2;

const dateOf = (iso: string) => new Date(`${iso}T12:00:00Z`);
// Monday of the week, as YYYY-MM-DD.
const weekOf = (iso: string) => {
  const d = dateOf(iso);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
};
const shiftDays = (iso: string, n: number) => new Date(dateOf(iso).getTime() + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (iso: string) => ((dateOf(iso).getUTCDay() + 6) % 7) + 1;
const mode = <T>(xs: T[]) => {
  const counts = new Map<T, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best: T | null = null, n = 0;
  for (const [x, k] of counts) if (k > n) { best = x; n = k; }
  return best;
};

// Discrete attendance milestone and birthday tags for staff/kiosk rosters.
// Counts attended visits strictly before this class so the tag stays identical
// before and right after check-in (e.g. 0 prior -> "1ª clase", 24 prior -> "Clase #25").
export async function milestoneTagsForRoster(
  env: Env,
  date: string,
  time: string,
  userIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(userIds.filter(Boolean))];
  const tags = new Map<string, string>();
  if (!unique.length) return tags;
  const jsonIds = JSON.stringify(unique);
  const [usersRes, visitsRes] = await env.DB.batch([
    env.DB.prepare("SELECT id, birthday FROM users WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL").bind(jsonIds),
    env.DB.prepare(
      `SELECT user_id AS userId, COUNT(*) AS prior FROM client_visits
       WHERE user_id IN (SELECT value FROM json_each(?1)) AND status = 'attended'
         AND (class_date < ?2 OR (class_date = ?2 AND COALESCE(class_time, '00:00') < ?3))
       GROUP BY user_id`,
    ).bind(jsonIds, date, time),
  ]);
  const birthdays = new Map((usersRes.results as { id: string; birthday: string | null }[]).map((u) => [u.id, u.birthday]));
  const prior = new Map((visitsRes.results as { userId: string; prior: number }[]).map((v) => [v.userId, v.prior]));
  const mmdd = date.slice(5, 10);
  for (const uid of unique) {
    const parts: string[] = [];
    if (birthdays.get(uid) === mmdd) parts.push("Cumpleaños");
    const classNumber = (prior.get(uid) ?? 0) + 1;
    if (CELEBRATED_MILESTONES.includes(classNumber)) {
      parts.push(classNumber === 1 ? "1ª clase" : `Clase #${classNumber}`);
    }
    if (parts.length) tags.set(uid, parts.join(" · "));
  }
  return tags;
}

export interface RoutineSuggestion {
  date: string;
  time: string;
  name: string;
  teacher: string;
  free: number;
  reason: string;
}

// Finds the next open, unbooked class matching the client's established attendance pattern.
export async function routineSuggestionFor(
  env: Env,
  userId: string,
  today: string,
  classes: { date: string; time: string; name: string; teacher: string; free: number; started: boolean; mine: unknown }[],
): Promise<RoutineSuggestion | null> {
  const open = classes.filter((k) => !k.started && !k.mine && k.free > 0);
  if (!open.length) return null;
  const { results } = await env.DB.prepare(
    `SELECT class_date AS date, class_time AS time FROM client_visits
     WHERE user_id = ? AND status = 'attended' AND class_date <= ? AND class_date >= ?
     ORDER BY class_date DESC LIMIT 60`,
  ).bind(userId, today, shiftDays(today, -180)).all<{ date: string; time: string | null }>();
  if (results.length < 2) return null;
  const favWeekday = mode(results.map((r) => weekdayOf(r.date)));
  const favHour = mode(results.filter((r) => r.time).map((r) => r.time!.slice(0, 2)));
  const favPair = mode(results.filter((r) => r.time).map((r) => `${weekdayOf(r.date)}:${r.time!.slice(0, 2)}`));

  let match: (typeof open)[number] | undefined;
  let reason = "Tu horario habitual";
  if (favPair) {
    const [wdStr, hr] = favPair.split(":");
    match = open.find((k) => String(weekdayOf(k.date)) === wdStr && k.time.slice(0, 2) === hr);
  }
  if (!match && favWeekday != null && favHour) {
    match = open.find((k) => weekdayOf(k.date) === favWeekday && k.time.slice(0, 2) === favHour);
  }
  if (!match && favHour) {
    match = open.find((k) => k.time.slice(0, 2) === favHour);
    reason = "Tu hora habitual";
  }
  if (!match && favWeekday != null) {
    match = open.find((k) => weekdayOf(k.date) === favWeekday);
    reason = "Tu día habitual";
  }
  return match ? { date: match.date, time: match.time, name: match.name, teacher: match.teacher, free: match.free, reason } : null;
}

export function registerMyStatsRoutes(app: Hono<AppEnv>) {
  app.get("/me/stats", requireRole("customer"), async (c) => {
    const me = c.get("user").id;
    const today = localToday(c.env);
    const thisWeek = weekOf(today);
    const [visits, booked, pref] = await c.env.DB.batch([
      c.env.DB.prepare("SELECT class_date AS date, class_time AS time FROM client_visits WHERE user_id = ? AND status = 'attended' AND class_date <= ? ORDER BY class_date")
        .bind(me, today),
      c.env.DB.prepare("SELECT class_date AS date FROM bookings WHERE user_id = ? AND status = 'booked' AND class_date BETWEEN ? AND ?")
        .bind(me, today, shiftDays(thisWeek, 6)),
      c.env.DB.prepare("SELECT weekly_goal AS weeklyGoal, notify_nudges AS notifyNudges FROM users WHERE id = ?").bind(me),
    ]);
    const rows = visits.results as { date: string; time: string | null }[];
    const bookedRows = booked.results as { date: string }[];
    const prefRow = pref.results[0] as { weeklyGoal: number | null; notifyNudges: number | null } | undefined;
    const days = [...new Set(rows.map((r) => r.date))];
    const weeks = new Set(days.map(weekOf));

    // The streak is alive while this week or last week has a class.
    let streak = 0;
    for (let w = weeks.has(thisWeek) ? thisWeek : shiftDays(thisWeek, -7); weeks.has(w); w = shiftDays(w, -7)) streak++;
    let best = 0, run = 0, prev: string | null = null;
    for (const w of [...weeks].sort()) {
      run = prev && shiftDays(prev, 7) === w ? run + 1 : 1;
      best = Math.max(best, run);
      prev = w;
    }

    const weekEnd = shiftDays(thisWeek, 6);
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = shiftDays(thisWeek, i);
      return { date: d, attended: days.includes(d), booked: bookedRows.some((b) => b.date === d) };
    });
    const months = Array.from({ length: 6 }, (_, i) => {
      const m = new Date(Date.UTC(dateOf(today).getUTCFullYear(), dateOf(today).getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7);
      return { month: m, classes: rows.filter((r) => r.date.startsWith(m)).length };
    });
    const total = rows.length;
    const weekday = mode(days.map((d) => ((dateOf(d).getUTCDay() + 6) % 7) + 1));
    const hour = mode(rows.filter((r) => r.time).map((r) => r.time!.slice(0, 2)));
    const nextMilestone = MILESTONES.find((m) => m > total) ?? null;
    const reachedMilestone = [...MILESTONES].reverse().find((m) => m <= total) ?? null;
    const recentCutoff = shiftDays(today, -3);
    const priorTotalBeforeRecent = rows.filter((r) => r.date < recentCutoff).length;
    const justHitMilestone = reachedMilestone != null && priorTotalBeforeRecent < reachedMilestone ? reachedMilestone : null;
    const weeklyGoal = prefRow?.weeklyGoal && prefRow.weeklyGoal >= 1 && prefRow.weeklyGoal <= 5 ? prefRow.weeklyGoal : DEFAULT_WEEKLY_GOAL;
    const thisWeekCount = rows.filter((r) => r.date >= thisWeek && r.date <= weekEnd).length;
    const lastWeek = shiftDays(thisWeek, -7);
    const returnedAfterBreak = total > 0 && (days[0] < thisWeek) && !weeks.has(lastWeek) && (weeks.has(thisWeek) || bookedRows.length > 0);
    return c.json({
      total,
      days: days.length,
      thisMonth: rows.filter((r) => r.date.startsWith(today.slice(0, 7))).length,
      last30: rows.filter((r) => r.date > shiftDays(today, -30)).length,
      streakWeeks: streak,
      bestStreakWeeks: best,
      attendedThisWeek: weeks.has(thisWeek),
      week,
      monthDays: Array.from({ length: new Date(Date.UTC(dateOf(today).getUTCFullYear(), dateOf(today).getUTCMonth() + 1, 0)).getUTCDate() }, (_, i) => {
        const date = `${today.slice(0, 7)}-${String(i + 1).padStart(2, "0")}`;
        return { date, attended: days.includes(date), booked: false };
      }),
      months,
      favoriteWeekday: weekday,          // 1 = Monday … 7 = Sunday, as in the rest of the API
      favoriteHour: hour ? Number(hour) : null,
      firstClass: days[0] ?? null,
      nextMilestone,
      reachedMilestone,
      classesToNextMilestone: nextMilestone != null ? nextMilestone - total : null,
      justHitMilestone,
      weeklyGoal,
      thisWeekCount,
      welcomeStage: total < 3 ? { done: total, target: 3 } : null,
      returnedAfterBreak,
      notifyNudges: prefRow?.notifyNudges !== 0,
    });
  });

  app.get("/me/preferences", requireRole("customer"), async (c) => {
    const row = await c.env.DB.prepare("SELECT weekly_goal AS weeklyGoal, notify_nudges AS notifyNudges FROM users WHERE id = ?")
      .bind(c.get("user").id).first<{ weeklyGoal: number | null; notifyNudges: number | null }>();
    return c.json({
      weeklyGoal: row?.weeklyGoal && row.weeklyGoal >= 1 && row.weeklyGoal <= 5 ? row.weeklyGoal : DEFAULT_WEEKLY_GOAL,
      notifyNudges: row?.notifyNudges !== 0,
    });
  });

  app.patch("/me/preferences", requireRole("customer"), async (c) => {
    const b = await c.req.json<{ weeklyGoal?: unknown; notifyNudges?: unknown }>().catch(() => ({} as { weeklyGoal?: unknown; notifyNudges?: unknown }));
    const updates: string[] = [];
    const binds: unknown[] = [];
    if (b.weeklyGoal !== undefined) {
      if (!Number.isInteger(b.weeklyGoal) || (b.weeklyGoal as number) < 1 || (b.weeklyGoal as number) > 5) {
        return c.json({ error: "invalid_setting" }, 400);
      }
      updates.push("weekly_goal = ?");
      binds.push(b.weeklyGoal);
    }
    if (b.notifyNudges !== undefined) {
      if (typeof b.notifyNudges !== "boolean") return c.json({ error: "invalid_setting" }, 400);
      updates.push("notify_nudges = ?");
      binds.push(b.notifyNudges ? 1 : 0);
    }
    if (updates.length) {
      binds.push(c.get("user").id);
      await c.env.DB.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ? AND deleted_at IS NULL`).bind(...binds).run();
    }
    const row = await c.env.DB.prepare("SELECT weekly_goal AS weeklyGoal, notify_nudges AS notifyNudges FROM users WHERE id = ?")
      .bind(c.get("user").id).first<{ weeklyGoal: number | null; notifyNudges: number | null }>();
    return c.json({
      weeklyGoal: row?.weeklyGoal && row.weeklyGoal >= 1 && row.weeklyGoal <= 5 ? row.weeklyGoal : DEFAULT_WEEKLY_GOAL,
      notifyNudges: row?.notifyNudges !== 0,
    });
  });
}
