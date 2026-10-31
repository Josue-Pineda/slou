import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { localToday } from "./util";

// Her own numbers for the app's Inicio: the week streak (weeks in a row with at
// least one class — pilates is not daily, so days would always break), the days
// she has come, this week's days, and a few facts from her classes. Built from
// client_visits, the same attendance the studio sees in her profile (SLOU
// check-ins and the classes brought over from Fitune).

const MILESTONES = [1, 5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000];
const DAY = 86_400_000;

const dateOf = (iso: string) => new Date(`${iso}T12:00:00Z`);
// Monday of the week, as YYYY-MM-DD.
const weekOf = (iso: string) => {
  const d = dateOf(iso);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
};
const shiftDays = (iso: string, n: number) => new Date(dateOf(iso).getTime() + n * DAY).toISOString().slice(0, 10);
const mode = <T>(xs: T[]) => {
  const counts = new Map<T, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best: T | null = null, n = 0;
  for (const [x, k] of counts) if (k > n) { best = x; n = k; }
  return best;
};

export function registerMyStatsRoutes(app: Hono<AppEnv>) {
  app.get("/me/stats", requireRole("customer"), async (c) => {
    const me = c.get("user").id;
    const today = localToday(c.env);
    const thisWeek = weekOf(today);
    const [visits, booked] = await c.env.DB.batch([
      c.env.DB.prepare("SELECT class_date AS date, class_time AS time FROM client_visits WHERE user_id = ? AND status = 'attended' AND class_date <= ? ORDER BY class_date")
        .bind(me, today),
      c.env.DB.prepare("SELECT class_date AS date FROM bookings WHERE user_id = ? AND status = 'booked' AND class_date BETWEEN ? AND ?")
        .bind(me, today, shiftDays(thisWeek, 6)),
    ]);
    const rows = visits.results as { date: string; time: string | null }[];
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

    const week = Array.from({ length: 7 }, (_, i) => {
      const d = shiftDays(thisWeek, i);
      return { date: d, attended: days.includes(d), booked: (booked.results as { date: string }[]).some((b) => b.date === d) };
    });
    const months = Array.from({ length: 6 }, (_, i) => {
      const m = new Date(Date.UTC(dateOf(today).getUTCFullYear(), dateOf(today).getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7);
      return { month: m, classes: rows.filter((r) => r.date.startsWith(m)).length };
    });
    const total = rows.length;
    const weekday = mode(days.map((d) => ((dateOf(d).getUTCDay() + 6) % 7) + 1));
    const hour = mode(rows.filter((r) => r.time).map((r) => r.time!.slice(0, 2)));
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
      nextMilestone: MILESTONES.find((m) => m > total) ?? null,
    });
  });
}
