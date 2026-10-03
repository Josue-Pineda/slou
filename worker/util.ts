import type { Env } from "./env";

const OFFSET = /^[+-]\d{1,2} hours$/;
// Local-time modifier for SQLite date functions; falls back to Mexico City.
export const tz = (env: Env) => (env.STUDIO_UTC_OFFSET && OFFSET.test(env.STUDIO_UTC_OFFSET) ? env.STUDIO_UTC_OFFSET : "-6 hours");

export const offsetHours = (env: Env) => Number(tz(env).split(" ")[0]);

// Today's date at the studio, as YYYY-MM-DD.
export function localToday(env: Env): string {
  return new Date(Date.now() + offsetHours(env) * 3_600_000).toISOString().slice(0, 10);
}

export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
