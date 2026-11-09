import type { Context, Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isMonth } from "./finance";
import { isDate } from "./util";
import { extensionAuth } from "./messages";

// Finanzas → Plataformas: the check-ins each platform validated in its portal
// (migration 0048). Loading a platform's report for a range replaces what was
// loaded before for that range, and matches every check-in to the SLOU visit of
// the same day and person, which then counts as attended with that platform.

type Ctx = Context<AppEnv>;
export const CHECKIN_PLATFORMS = ["fitpass", "totalpass", "wellhub"] as const;
type Platform = (typeof CHECKIN_PLATFORMS)[number];
export interface CheckinRow { date: string; time?: string | null; name?: string | null }
interface Candidate { id: string; time: string | null; platform: string | null; status: string; name: string; ext: string | null }

const words = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);

// Same person: same first name and a surname in common (or only one name known),
// or, failing that, a surname in common in the same class with the same platform
// (the platform account is sometimes under another first name).
export function nameScore(a: string, b: string): number {
  const A = words(a), B = words(b);
  if (!A.length || !B.length) return 0;
  const shared = A.slice(1).some((w) => B.slice(1).includes(w));
  if (A[0] === B[0] && (A.length === 1 || B.length === 1 || shared)) return 2;
  return shared ? 1 : 0;
}

const hour = (t: string | null | undefined) => (t && /^\d{2}:/.test(t) ? Number(t.slice(0, 2)) : null);

// The best unused visit for a check-in, or null.
export function pick(row: CheckinRow, platform: Platform, day: Candidate[], used: Set<string>): Candidate | null {
  let best: { c: Candidate; score: number } | null = null;
  const h = hour(row.time);
  for (const c of day) {
    if (used.has(c.id) || (c.platform && c.platform !== platform)) continue;
    const ch = hour(c.time);
    const sameClass = h != null && ch != null && Math.abs(ch - h) <= 1;
    let score: number;
    if (row.name) {
      const n = nameScore(row.name, c.name);
      if (n === 0 || (n === 1 && !(sameClass && c.platform === platform))) continue;
      score = n * 10;
    } else {
      // Wellhub reports how many came each day, not who: its own visits of that day.
      if (c.platform !== platform) continue;
      score = 10;
    }
    score += (c.platform === platform ? 4 : 0) + (c.status === "attended" ? 2 : 0) + (sameClass ? 3 : 0) + (h != null && ch === h ? 1 : 0);
    if (!best || score > best.score) best = { c, score };
  }
  return best?.c ?? null;
}

export async function loadCheckins(c: Ctx, platform: Platform, from: string, to: string, rows: CheckinRow[]) {
  const db = c.env.DB, at = now(), by = c.get("user").id;
  const { results } = await db.prepare(
    `SELECT v.id, v.class_date AS date, v.class_time AS time, v.platform, v.status, v.external_id AS ext,
            TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name
     FROM client_visits v JOIN users u ON u.id = v.user_id
     WHERE v.class_date BETWEEN ?1 AND ?2 AND v.status <> 'cancelled'
       AND (v.platform IS NULL OR v.platform = ?3) AND v.package_id IS NULL`,
  ).bind(from, to, platform).all<Candidate & { date: string }>();
  const byDay = new Map<string, Candidate[]>();
  for (const r of results) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
  const used = new Set<string>();
  // Named check-ins first, so a Wellhub day count takes only the visits left over.
  const ordered = [...rows].sort((a, b) => Number(!a.name) - Number(!b.name));
  const out = ordered.map((r) => {
    const v = pick(r, platform, byDay.get(r.date) ?? [], used);
    if (v) used.add(v.id);
    return { id: crypto.randomUUID(), ...r, visit: v };
  });
  const matched = out.filter((o) => o.visit).map((o) => o.visit!);
  const stmts: D1PreparedStatement[] = [
    // Visits confirmed by an earlier load of this range go back to what Fitune says next time.
    db.prepare(
      `UPDATE client_visits SET platform_checkin_at = NULL
       WHERE id IN (SELECT visit_id FROM platform_checkins WHERE platform = ?1 AND check_date BETWEEN ?2 AND ?3)`,
    ).bind(platform, from, to),
    db.prepare("DELETE FROM platform_checkins WHERE platform = ?1 AND check_date BETWEEN ?2 AND ?3").bind(platform, from, to),
    db.prepare(
      `INSERT INTO platform_checkins (id, platform, check_date, check_time, name, visit_id, created_by, created_at)
       SELECT j.value ->> 'id', ?1, j.value ->> 'date', j.value ->> 'time', j.value ->> 'name', j.value ->> 'visit', ?2, ?3 FROM json_each(?4) j`,
    ).bind(platform, by, at, JSON.stringify(out.map((o) => ({ id: o.id, date: o.date, time: o.time ?? null, name: o.name ?? null, visit: o.visit?.id ?? null })))),
    db.prepare(
      `UPDATE client_visits SET status = 'attended', platform = ?1, platform_checkin_at = ?2 WHERE id IN (SELECT value FROM json_each(?3))`,
    ).bind(platform, at, JSON.stringify(matched.map((v) => v.id))),
    // The Fitune reservation of that class, for the attendance analysis.
    db.prepare(
      `UPDATE bookings SET status = 'attended',
              via = CASE WHEN via = 'package' AND package_id IS NULL THEN ?1 ELSE via END, updated_at = ?2
       WHERE source = 'fitune' AND status IN ('booked', 'no_show') AND external_id IN (SELECT value FROM json_each(?3))`,
    ).bind(platform, at, JSON.stringify(matched.map((v) => v.ext).filter(Boolean))),
  ];
  await db.batch(stmts);
  const changed = matched.filter((v) => v.status !== "attended" || v.platform !== platform).length;
  return {
    platform, from, to, checkins: out.length, matched: matched.length, changed,
    unmatched: out.filter((o) => !o.visit).map((o) => ({ date: o.date, time: o.time ?? null, name: o.name ?? null })),
  };
}

// "dd/mm/yyyy hh:mm Nombre", "yyyy-mm-dd hh:mm Nombre", "yyyy-mm-dd 3" (Wellhub: how
// many that day), separated by spaces, tabs or "|". Lines that are not a check-in are skipped.
export function parseCheckins(text: string): CheckinRow[] {
  const rows: CheckinRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
    const m = /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?: (\d{1,2}):(\d{2})(?: ?([ap])\.? ?m\.?)?)?(?: (.*))?$/i.exec(line);
    if (!m) continue;
    const date = m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6]}-${m[5].padStart(2, "0")}-${m[4].padStart(2, "0")}`;
    if (!isDate(date)) continue;
    let time: string | null = null;
    if (m[7]) {
      let h = Number(m[7]);
      if (m[9]?.toLowerCase() === "p" && h < 12) h += 12;
      if (m[9]?.toLowerCase() === "a" && h === 12) h = 0;
      time = `${String(h).padStart(2, "0")}:${m[8]}`;
    }
    const rest = (m[10] ?? "").replace(/\b(validado|validated|check-?in)\b/gi, "").trim();
    if (/^\d{1,3}$/.test(rest)) { for (let n = 0; n < Number(rest); n++) rows.push({ date, time, name: null }); continue; }
    rows.push({ date, time, name: rest.slice(0, 120) || null });
  }
  return rows;
}

function cleanRows(raw: unknown, from: string, to: string): CheckinRow[] {
  return (Array.isArray(raw) ? (raw as CheckinRow[]) : [])
    .filter((r) => r && isDate(r.date) && r.date >= from && r.date <= to)
    .map((r) => ({ date: r.date, time: typeof r.time === "string" && /^\d{2}:\d{2}$/.test(r.time) ? r.time : null, name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 120) : null }));
}

// Last nightly sync per platform, kept in studio_settings('platform_sync') as
// { fitpass: { at, from, to, rows, matched, error }, ... }. A failure keeps the
// last good sync's date in okAt, so Finanzas can say how old the data is.
export interface SyncStatus { at: string; okAt: string | null; from?: string; to?: string; rows: number | null; matched?: number; error: string | null }
export async function syncStatus(db: D1Database): Promise<Partial<Record<Platform, SyncStatus>>> {
  const r = await db.prepare("SELECT value FROM studio_settings WHERE key = 'platform_sync'").first<{ value: string }>();
  try { return r ? JSON.parse(r.value) : {}; } catch { return {}; }
}
async function saveSync(c: Ctx, platform: Platform, s: Omit<SyncStatus, "at" | "okAt">) {
  const all = await syncStatus(c.env.DB);
  const at = now();
  const status: SyncStatus = { ...s, at, okAt: s.error ? all[platform]?.okAt ?? null : at };
  all[platform] = status;
  await c.env.DB.prepare("INSERT INTO studio_settings (key, value) VALUES ('platform_sync', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(all)).run();
  return { platform, ...status };
}

export function registerPlatformCheckinRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");

  // Load a platform's report: { platform, from, to, rows } or { platform, from, to, text }.
  app.post("/admin/finance/platform-checkins", admin, async (c) => {
    const b = await c.req.json<{ platform?: string; from?: string; to?: string; rows?: CheckinRow[]; text?: string }>().catch(() => ({} as Record<string, never>));
    const platform = b.platform as Platform;
    if (!CHECKIN_PLATFORMS.includes(platform)) return c.json({ error: "invalid_platform" }, 400);
    if (!isDate(b.from) || !isDate(b.to) || b.from > b.to) return c.json({ error: "invalid_range" }, 400);
    const rows = cleanRows(typeof b.text === "string" ? parseCheckins(b.text) : b.rows, b.from, b.to);
    if (rows.length > 2000) return c.json({ error: "too_many" }, 400);
    return c.json(await loadCheckins(c, platform, b.from, b.to, rows));
  });

  // The Chrome extension's nightly sync: the last days of each portal, read with
  // the sessions already open in Chrome. { platform, from, to, rows } replaces that
  // range like a manual load; { platform, error } only records that it failed.
  app.post("/fitune/platform-checkins", async (c) => {
    const denied = await extensionAuth(c);
    if (denied) return denied;
    const b = await c.req.json<{ platform?: string; from?: string; to?: string; rows?: unknown; error?: string }>().catch(() => ({} as Record<string, never>));
    const platform = b.platform as Platform;
    if (!CHECKIN_PLATFORMS.includes(platform)) return c.json({ error: "invalid_platform" }, 400);
    const range = isDate(b.from) && isDate(b.to) && b.from <= b.to ? { from: b.from, to: b.to } : null;
    if (typeof b.error === "string" && b.error.trim()) {
      return c.json(await saveSync(c, platform, { ...range, rows: null, error: b.error.trim().slice(0, 300) }));
    }
    if (!range) return c.json({ error: "invalid_range" }, 400);
    if ((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 > 92) return c.json({ error: "range_too_long" }, 400);
    if (!Array.isArray(b.rows)) return c.json({ error: "invalid_rows" }, 400);
    const rows = cleanRows(b.rows, range.from, range.to);
    if (rows.length > 2000) return c.json({ error: "too_many" }, 400);
    // A portal that answers empty (an expired session) must not erase what was loaded.
    if (!rows.length) {
      const had = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM platform_checkins WHERE platform = ?1 AND check_date BETWEEN ?2 AND ?3")
        .bind(platform, range.from, range.to).first<{ n: number }>();
      if (had?.n) return c.json(await saveSync(c, platform, { ...range, rows: 0, error: "empty_report" }), 409);
    }
    const result = await loadCheckins(c, platform, range.from, range.to, rows);
    await saveSync(c, platform, { ...range, rows: result.checkins, matched: result.matched, error: null });
    return c.json(result);
  });

  // What was loaded for a month, with whom each check-in was matched.
  app.get("/admin/finance/platform-checkins", admin, async (c) => {
    const month = c.req.query("month");
    const platform = c.req.query("platform");
    if (!isMonth(month) || !CHECKIN_PLATFORMS.includes(platform as Platform)) return c.json({ error: "invalid_query" }, 400);
    const { results } = await c.env.DB.prepare(
      `SELECT k.check_date AS date, k.check_time AS time, k.name, v.user_id AS userId,
              TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS client
       FROM platform_checkins k LEFT JOIN client_visits v ON v.id = k.visit_id LEFT JOIN users u ON u.id = v.user_id
       WHERE k.platform = ?1 AND substr(k.check_date, 1, 7) = ?2 ORDER BY k.check_date, k.check_time`,
    ).bind(platform, month).all();
    return c.json({ month, platform, checkins: results });
  });
}
