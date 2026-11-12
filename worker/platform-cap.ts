// Platforms that pay at most N visits per person a month
// (income_sources.visit_cap_per_person, 0054; TotalPass pays 12). Visits past the
// cap are not paid: income estimates stop counting them, and staff sees who
// reached the cap so the studio can offer her one of its own packages.

// A visit counts by the platform's rule (Finanzas → Plataformas): on a day with the
// platform's check-ins loaded, those check-ins; on any other day, SLOU's attended
// visits. A check-in nobody in SLOU matched counts under the name the portal gave.
const VISITS_SQL = `
  WITH k AS (SELECT k.platform, k.check_date AS d, v.user_id AS uid, k.name AS nm
             FROM platform_checkins k LEFT JOIN client_visits v ON v.id = k.visit_id
             WHERE substr(k.check_date, 1, 7) BETWEEN ?1 AND ?2),
       v AS (SELECT platform, class_date AS d, user_id AS uid, NULL AS nm FROM client_visits
             WHERE platform IS NOT NULL AND status = 'attended' AND substr(class_date, 1, 7) BETWEEN ?1 AND ?2),
       a AS (SELECT * FROM k UNION ALL SELECT * FROM v WHERE NOT EXISTS (SELECT 1 FROM k WHERE k.platform = v.platform AND k.d = v.d))
  SELECT a.platform, substr(a.d, 1, 7) AS month, COALESCE(a.uid, 'name:' || lower(trim(a.nm))) AS person,
         MAX(a.uid) AS userId, COUNT(*) AS visits,
         COALESCE(NULLIF(TRIM(COALESCE(MAX(u.first_name), '') || ' ' || COALESCE(MAX(u.last_name), '')), ''), MAX(a.nm)) AS name
  FROM a LEFT JOIN users u ON u.id = a.uid
  GROUP BY a.platform, month, person`;

export type PersonVisits = { platform: string; month: string; person: string; userId: string | null; name: string; visits: number };
export type CapReached = { platform: string; platformName: string; userId: string | null; name: string; visits: number; cap: number };

export const platformKey = (name: string) => name.toLowerCase().replace(/\s+/g, "");

export async function personVisits(db: D1Database, from: string, to: string) {
  return (await db.prepare(VISITS_SQL).bind(from, to).all<PersonVisits>()).results;
}

// Cap per platform key (the platform column of visits and check-ins), from the active platforms.
export async function visitCaps(db: D1Database) {
  const { results } = await db.prepare("SELECT name, visit_cap_per_person AS cap FROM income_sources WHERE kind = 'platform' AND active = 1 AND visit_cap_per_person > 0")
    .all<{ name: string; cap: number }>();
  return new Map(results.map((r) => [platformKey(r.name), { cap: r.cap, name: r.name }]));
}

// Paid visits per platform and month: each person counts up to the platform's cap.
export function paidVisits(rows: PersonVisits[], caps: Map<string, { cap: number }>) {
  const out = new Map<string, number>();
  for (const r of rows) {
    const cap = caps.get(r.platform)?.cap;
    const k = `${r.platform}|${r.month}`;
    out.set(k, (out.get(k) ?? 0) + (cap ? Math.min(r.visits, cap) : r.visits));
  }
  return out;
}

// People who already used every paid visit of the month on a capped platform.
export async function capReached(db: D1Database, month: string, userId?: string): Promise<CapReached[]> {
  const caps = await visitCaps(db);
  if (!caps.size) return [];
  const rows = await personVisits(db, month, month);
  return rows
    .filter((r) => caps.has(r.platform) && r.visits >= caps.get(r.platform)!.cap && (!userId || r.userId === userId))
    .map((r) => ({ platform: r.platform, platformName: caps.get(r.platform)!.name, userId: r.userId, name: r.name, visits: r.visits, cap: caps.get(r.platform)!.cap }))
    .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, "es"));
}
