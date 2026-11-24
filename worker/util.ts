import type { Env } from "./env";

const OFFSET = /^[+-]\d{1,2} hours$/;
// Local-time modifier for SQLite date functions; falls back to Mexico City.
export const tz = (env: Env) => (env.STUDIO_UTC_OFFSET && OFFSET.test(env.STUDIO_UTC_OFFSET) ? env.STUDIO_UTC_OFFSET : "-6 hours");

export const offsetHours = (env: Env) => Number(tz(env).split(" ")[0]);

// Today's date at the studio, as YYYY-MM-DD.
export function localToday(env: Env, at = Date.now()): string {
  return new Date(at + offsetHours(env) * 3_600_000).toISOString().slice(0, 10);
}

// Studio wall time is authoritative; a device clock never opens a roster.
export function rosterOpensAt(env: Env, date: string, time: string) {
  return Date.parse(`${date}T${time}:00Z`) - offsetHours(env) * 3_600_000 - 15 * 60_000;
}

// A UTC timestamp (created_at) as the studio's local date: a client who signs up
// at 7 pm in CDMX signed up that day, not the next.
export const localDate = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * 3_600_000).toISOString().slice(0, 10);
// Class hours are stored as HH:MM (24 h) so they sort and group. Accepts what
// people type or spreadsheets export ("7:00", "7:00 pm", "7:00 p.m.", "19:00:00");
// null when it is not an hour. An old import stored "7:00 am" and split the stats.
export function normalizeTime(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^\s*(\d{1,2}):([0-5]\d)(?::\d{2})?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(v);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0); }
  return h <= 23 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
}
export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
