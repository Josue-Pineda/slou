import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { STAMPS_PER_REWARD, STUDIO_BEDS } from "./rules";
import { localDate, localToday, offsetHours, tz } from "./util";
import { RETURNED_SQL } from "./messages";
import { IS_CLIENT } from "./db";

const PERIODS = [7, 30, 90] as const;

function daysBack(today: string, n: number): string[] {
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

// Monday of the week, as the SQL below computes it.
const weekStart = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10);
};

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // keep spreadsheets from running a cell as a formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export interface CustomerRow {
  id: string;
  public_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  phone: string | null;
  created_at: string;
  marketing_opt_in: number;
  birthday: string | null;
  referral_source: string | null;
  favorite: string | null;
  balance: number;
  smoothies: number;
  last_visit: string | null;
}

const CUSTOMER_FILTERS: Record<string, string> = {
  all: "",
  optin: "AND u.marketing_opt_in = 1",
  reward: `AND COALESCE(st.balance, 0) >= ${STAMPS_PER_REWARD}`,
  inactive: "AND (lv.last_visit IS NULL OR lv.last_visit < date('now', '{OFF}', '-30 days'))",
  birthday: "AND u.birthday IS NOT NULL AND substr(u.birthday, 1, 2) = strftime('%m', 'now', ?)",
};

// last_visit is a local date (YYYY-MM-DD): her last class (SLOU or Fitune) or
// Front Desk purchase, whichever is later. Classes count most: many clients
// never buy at the Front Desk. `off` is tz(env), already validated.
export const CUSTOMER_SQL = (filter: string, off = "-6 hours", limit: number | null = 1000) => `
  SELECT u.id, u.public_id, u.first_name, u.last_name, u.email, u.phone, u.created_at, u.marketing_opt_in,
         u.birthday, u.referral_source, fp.name AS favorite,
         COALESCE(st.balance, 0) AS balance, COALESCE(sm.n, 0) AS smoothies, lv.last_visit
  FROM users u
  LEFT JOIN products fp ON fp.id = u.favorite_product_id
  LEFT JOIN (SELECT user_id, SUM(qty) AS balance FROM stamp_events GROUP BY user_id) st ON st.user_id = u.id
  LEFT JOIN (SELECT s.customer_id, SUM(i.qty) AS n FROM sales s JOIN sale_items i ON i.sale_id = s.id
             WHERE s.voided_at IS NULL AND i.category = 'smoothie' GROUP BY s.customer_id) sm ON sm.customer_id = u.id
  LEFT JOIN (SELECT user_id, MAX(d) AS last_visit FROM (
               SELECT customer_id AS user_id, date(created_at, '${off}') AS d FROM sales WHERE voided_at IS NULL AND customer_id IS NOT NULL
               UNION ALL SELECT user_id, class_date FROM client_visits WHERE status = 'attended' AND class_date <= date('now', '${off}')
             ) GROUP BY user_id) lv ON lv.user_id = u.id
  WHERE ${IS_CLIENT("u")} AND u.deleted_at IS NULL ${(CUSTOMER_FILTERS[filter] ?? "").replace("{OFF}", off)}
    AND (? = '' OR LOWER(u.first_name || ' ' || COALESCE(u.last_name, '')) LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)
  ORDER BY u.created_at DESC
  ${limit ? `LIMIT ${limit}` : ""}`;

export function registerDashboardRoutes(app: Hono<AppEnv>) {
  // Classes and attendance: where and with whom the studio fills up. Attendance
  // is people per class over the 6 reformers; cancelled classes are counted apart.
  app.get("/admin/stats/classes", requireRole("admin"), async (c) => {
    const days = [7, 30, 90].find((n) => String(n) === c.req.query("days")) ?? 30;
    const today = localToday(c.env);
    const from = new Date(Date.parse(`${today}T12:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const db = c.env.DB;
    const base = `FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id LEFT JOIN income_sources src ON src.id = k.source_id
                  WHERE k.voided_at IS NULL AND k.class_date BETWEEN ?1 AND ?2`;
    const live = `${base} AND k.cancelled = 0 AND k.people IS NOT NULL`;
    const wd = "((CAST(strftime('%w', k.class_date) AS INTEGER) + 6) % 7) + 1";
    const agg = "COUNT(*) AS classes, SUM(k.people) AS people, ROUND(AVG(k.people), 2) AS avg";
    const [summary, byTeacher, byHour, byWeekday, bySlot, best, worst, byGroup, visitsByWeekday] = await db.batch([
      db.prepare(`SELECT COUNT(*) AS classes, SUM(CASE WHEN k.cancelled = 0 THEN COALESCE(k.people, 0) END) AS people,
                         SUM(k.cancelled) AS cancelled, SUM(CASE WHEN k.cancelled = 0 AND k.people = 0 THEN 1 ELSE 0 END) AS empty,
                         ROUND(AVG(CASE WHEN k.cancelled = 0 THEN k.people END), 2) AS avg ${base}`).bind(from, today),
      db.prepare(`SELECT t.name AS label, ${agg} ${live} GROUP BY t.id ORDER BY avg DESC`).bind(from, today),
      db.prepare(`SELECT printf('%02d:00', CAST(k.class_time AS INTEGER)) AS label, ${agg} ${live} AND k.class_time IS NOT NULL GROUP BY label ORDER BY label`).bind(from, today),
      db.prepare(`SELECT ${wd} AS wd, ${agg} ${live} GROUP BY wd ORDER BY wd`).bind(from, today),
      // A "class" in the timetable sense: weekday + hour.
      db.prepare(`SELECT ${wd} AS wd, k.class_time AS time, GROUP_CONCAT(DISTINCT t.name) AS teachers, ${agg} ${live} AND k.class_time IS NOT NULL
                  GROUP BY wd, k.class_time ORDER BY avg DESC, classes DESC`).bind(from, today),
      db.prepare(`SELECT k.class_date AS date, k.class_time AS time, t.name AS teacher, k.people, src.name AS client ${live} ORDER BY k.people DESC, k.class_date DESC LIMIT 5`).bind(from, today),
      db.prepare(`SELECT k.class_date AS date, k.class_time AS time, t.name AS teacher, k.people, src.name AS client ${live} ORDER BY k.people ASC, k.class_date DESC LIMIT 5`).bind(from, today),
      db.prepare(`SELECT COALESCE(src.name, 'Estudio') AS label, ${agg} ${live} GROUP BY label ORDER BY classes DESC`).bind(from, today),
      // Who came, from every source (SLOU check-ins and Fitune), so a day with no
      // class recorded in Clases (Sundays, so far) still shows its visits.
      db.prepare(`SELECT ((CAST(strftime('%w', class_date) AS INTEGER) + 6) % 7) + 1 AS wd, COUNT(*) AS visits FROM client_visits
                  WHERE status = 'attended' AND class_date BETWEEN ?1 AND ?2 GROUP BY wd`).bind(from, today),
    ]);
    return c.json({
      days, from, to: today, beds: STUDIO_BEDS,
      summary: summary.results[0], byTeacher: byTeacher.results, byHour: byHour.results, byWeekday: byWeekday.results, visitsByWeekday: visitsByWeekday.results,
      bySlot: bySlot.results, best: best.results, worst: worst.results, byGroup: byGroup.results,
    });
  });

  // Retention by month: who came, who was new, who stayed from the month before
  // and who stopped coming; plus First Time conversion by the month it was bought.
  app.get("/admin/stats/retention", requireRole("admin"), async (c) => {
    const today = localToday(c.env);
    const months = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - (6 - i), 1));
      return d.toISOString().slice(0, 7);
    });
    const db = c.env.DB;
    const [active, first, ft, names] = await db.batch([
      db.prepare(`SELECT user_id AS u, substr(class_date, 1, 7) AS m, MAX(class_date) AS last FROM client_visits
                  WHERE status = 'attended' AND class_date >= ? AND class_date <= ? GROUP BY u, m`).bind(`${months[0]}-01`, today),
      db.prepare("SELECT user_id AS u, substr(MIN(class_date), 1, 7) AS m FROM client_visits WHERE status = 'attended' GROUP BY user_id"),
      db.prepare(`SELECT p.user_id AS u, substr(COALESCE(p.purchased_on, (SELECT MIN(f.class_date) FROM client_visits f WHERE f.package_id = p.id)), 1, 7) AS m,
                         ${RETURNED_SQL} AS returned
                  FROM client_packages p WHERE LOWER(p.name) LIKE '%first time%'`),
      db.prepare("SELECT id, first_name AS first, last_name AS last, phone FROM users WHERE deleted_at IS NULL AND id IN (SELECT user_id FROM client_visits WHERE status = 'attended' AND class_date >= ?)").bind(`${months[4]}-01`),
    ]);
    const byMonth = new Map<string, Map<string, string>>();
    for (const r of active.results as { u: string; m: string; last: string }[]) {
      if (!byMonth.has(r.m)) byMonth.set(r.m, new Map());
      byMonth.get(r.m)!.set(r.u, r.last);
    }
    const firstMonth = new Map((first.results as { u: string; m: string }[]).map((r) => [r.u, r.m]));
    // One First Time per client: the earliest; she converted if any of hers did.
    const ftBy = new Map<string, { m: string; returned: boolean }>();
    for (const r of ft.results as { u: string; m: string | null; returned: number }[]) {
      if (!r.m) continue;
      const prev = ftBy.get(r.u);
      ftBy.set(r.u, { m: prev && prev.m < r.m ? prev.m : r.m, returned: !!r.returned || !!prev?.returned });
    }
    const rows = months.slice(1).map((m, i) => {
      const cur = byMonth.get(m) ?? new Map();
      const prev = byMonth.get(months[i]) ?? new Map();
      const stayed = [...prev.keys()].filter((u) => cur.has(u)).length;
      const fts = [...ftBy.values()].filter((f) => f.m === m);
      return {
        month: m, partial: today.startsWith(m), active: cur.size,
        newClients: [...cur.keys()].filter((u) => firstMonth.get(u) === m).length,
        stayed, lost: prev.size - stayed, prevActive: prev.size,
        retention: prev.size ? Math.round((stayed / prev.size) * 100) : null,
        firstTime: fts.length, converted: fts.filter((f) => f.returned).length,
      };
    });
    // Who came last month and has not come this month: the list to call.
    const who = new Map((names.results as { id: string; first: string | null; last: string | null; phone: string | null }[]).map((r) => [r.id, r]));
    const lastM = byMonth.get(months[5]) ?? new Map(), thisM = byMonth.get(months[6]) ?? new Map();
    const lost = [...lastM].filter(([u]) => !thisM.has(u)).map(([u, last]) => ({
      id: u, name: [who.get(u)?.first, who.get(u)?.last].filter(Boolean).join(" ") || "Clienta", phone: who.get(u)?.phone ?? null, lastVisit: last,
    })).sort((a, b) => b.lastVisit.localeCompare(a.lastVisit));
    return c.json({ months: rows, lost, lostMonth: months[5] });
  });

  app.get("/admin/dashboard", requireRole("admin"), async (c) => {
    const days = PERIODS.find((p) => String(p) === c.req.query("days")) ?? 30;
    const off = tz(c.env);
    const today = localToday(c.env);
    const range = daysBack(today, days);
    const from = range[0];
    const db = c.env.DB;
    const live = `s.voided_at IS NULL AND date(s.created_at, '${off}') >= '${from}'`;

    // Every client (IS_CLIENT: a phone, a visit or a booking) and the local day she
    // first showed up: her sign-up, first class or first booking, whichever came first.
    // Fitune's import created hundreds of users on one day (2026-10-26); counting them
    // from that day would show a jump that never happened.
    const CLIENTS_SEEN = `WITH c AS (
      SELECT u.marketing_opt_in, MIN(date(u.created_at, '${off}'),
               COALESCE((SELECT MIN(v.class_date) FROM client_visits v WHERE v.user_id = u.id), '9999-12-31'),
               COALESCE((SELECT MIN(b.class_date) FROM bookings b WHERE b.user_id = u.id), '9999-12-31')) AS first
      FROM users u WHERE ${IS_CLIENT("u")} AND u.deleted_at IS NULL)`;
    const [kpi, items, byDay, byProduct, byHour, signups, pending, lowStock, customers] = await db.batch([
      db.prepare(`SELECT COUNT(*) AS sales, COALESCE(SUM(total_cents), 0) AS revenue,
                         COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN total_cents END), 0) AS cash,
                         COALESCE(SUM(CASE WHEN payment_method = 'card' THEN total_cents END), 0) AS card,
                         COALESCE(SUM(CASE WHEN payment_method = 'stripe' THEN total_cents END), 0) AS online,
                         COALESCE(SUM(CASE WHEN customer_id IS NOT NULL THEN 1 END), 0) AS withCard
                  FROM sales s WHERE ${live}`),
      db.prepare(`SELECT COALESCE(SUM(CASE WHEN i.category = 'smoothie' AND i.is_reward = 0 THEN i.qty END), 0) AS smoothies,
                         COALESCE(SUM(CASE WHEN i.is_reward = 1 THEN i.qty END), 0) AS rewards,
                         COALESCE(SUM(CASE WHEN i.category = 'merch' THEN i.qty END), 0) AS merch,
                         COALESCE(SUM(CASE WHEN i.category = 'other' THEN i.qty END), 0) AS drinks
                  FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${live}`),
      db.prepare(`SELECT date(s.created_at, '${off}') AS day,
                         COALESCE(SUM(CASE WHEN i.category = 'smoothie' THEN i.qty END), 0) AS smoothies,
                         COALESCE(SUM(CASE WHEN i.category = 'merch' THEN i.qty END), 0) AS merch,
                         COALESCE(SUM(CASE WHEN i.category = 'other' THEN i.qty END), 0) AS drinks
                  FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${live} GROUP BY day`),
      db.prepare(`SELECT i.name, i.category, SUM(i.qty) AS qty, SUM(i.qty * i.unit_price_cents) AS revenue,
                         SUM(CASE WHEN i.is_reward = 1 THEN i.qty ELSE 0 END) AS rewards
                  FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE ${live}
                  GROUP BY i.product_id ORDER BY qty DESC LIMIT 15`),
      // Tickets per hour (it counted smoothies until they left the menu on 2026-10-29).
      db.prepare(`SELECT CAST(strftime('%H', s.created_at, '${off}') AS INTEGER) AS hour, COUNT(*) AS qty
                  FROM sales s WHERE ${live} GROUP BY hour`),
      db.prepare(`${CLIENTS_SEEN} SELECT date(first, '-6 days', 'weekday 1') AS week, COUNT(*) AS n
                  FROM c WHERE first >= date('${today}', '-83 days') GROUP BY week`),
      db.prepare(`SELECT COALESCE(SUM(b / ${STAMPS_PER_REWARD}), 0) AS rewards FROM
                  (SELECT SUM(qty) AS b FROM stamp_events GROUP BY user_id)`),
      db.prepare(`SELECT p.name, (SELECT COALESCE(SUM(m.qty), 0) FROM inventory_movements m WHERE m.product_id = p.id) AS stock
                  FROM products p WHERE p.active = 1 AND p.track_stock = 1 AND stock <= 3 ORDER BY stock`),
      db.prepare(`${CLIENTS_SEEN} SELECT COUNT(*) AS total,
                         COALESCE(SUM(CASE WHEN first >= '${from}' THEN 1 END), 0) AS fresh,
                         COALESCE(SUM(marketing_opt_in), 0) AS optIn
                  FROM c`),
    ]);

    type R = Record<string, number>;
    const k = kpi.results[0] as R;
    const it = items.results[0] as R;
    const dayMap = new Map((byDay.results as { day: string; smoothies: number; merch: number; drinks: number }[]).map((d) => [d.day, d]));
    const hourMap = new Map((byHour.results as { hour: number; qty: number }[]).map((h) => [h.hour, h.qty]));
    const weekMap = new Map((signups.results as { week: string; n: number }[]).map((w) => [w.week, w.n]));
    const weeks = [...new Set(daysBack(today, 84).map(weekStart))];
    const cu = customers.results[0] as R;

    return c.json({
      days,
      from,
      to: today,
      kpis: {
        customers: cu.total,
        newCustomers: cu.fresh,
        optIn: cu.optIn,
        sales: k.sales,
        revenueCents: k.revenue,
        cashCents: k.cash,
        cardCents: k.card,
        onlineCents: k.online,
        salesWithCardPct: k.sales ? Math.round((k.withCard / k.sales) * 100) : 0,
        smoothies: it.smoothies,
        rewardsRedeemed: it.rewards,
        merch: it.merch,
        drinks: it.drinks,
        rewardsPending: (pending.results[0] as R).rewards,
      },
      byDay: range.map((day) => ({ day, smoothies: dayMap.get(day)?.smoothies ?? 0, merch: dayMap.get(day)?.merch ?? 0, drinks: dayMap.get(day)?.drinks ?? 0 })),
      byProduct: byProduct.results,
      byHour: Array.from({ length: 24 }, (_, h) => ({ hour: h, qty: hourMap.get(h) ?? 0 })).filter((h, _i, all) => {
        const used = all.filter((x) => x.qty > 0).map((x) => x.hour);
        const lo = Math.min(7, ...used);
        const hi = Math.max(21, ...used);
        return h.hour >= lo && h.hour <= hi;
      }),
      signupsByWeek: weeks.map((week) => ({ week, n: weekMap.get(week) ?? 0 })),
      lowStock: lowStock.results,
    });
  });

  app.get("/admin/customers", requireRole("admin"), async (c) => {
    const filter = c.req.query("filter") ?? "all";
    const q = (c.req.query("q") ?? "").trim().toLowerCase().replace(/[%_]/g, "");
    const like = `%${q}%`;
    const digits = q.replace(/\D/g, "");
    const binds = [...(filter === "birthday" ? [tz(c.env)] : []), q, like, like, digits.length >= 4 ? `%${digits}%` : "-"];
    const { results } = await c.env.DB.prepare(CUSTOMER_SQL(filter, tz(c.env))).bind(...binds).all<CustomerRow>();
    return c.json({
      customers: results.map((r) => ({
        id: r.id,
        publicId: r.public_id,
        firstName: r.first_name,
        lastName: r.last_name,
        name: [r.first_name, r.last_name].filter(Boolean).join(" "),
        email: r.email,
        phone: r.phone,
        createdAt: r.created_at,
        marketingOptIn: r.marketing_opt_in === 1,
        birthday: r.birthday,
        referralSource: r.referral_source,
        favorite: r.favorite,
        balance: r.balance,
        rewardsAvailable: Math.floor(r.balance / STAMPS_PER_REWARD),
        smoothies: r.smoothies,
        lastVisit: r.last_visit,
      })),
    });
  });

  app.get("/admin/customers.csv", requireRole("admin"), async (c) => {
    const filter = c.req.query("filter") === "optin" ? "optin" : "all";
    const { results } = await c.env.DB.prepare(CUSTOMER_SQL(filter, tz(c.env), null)).bind("", "%%", "%%", "-").all<CustomerRow>();
    const header = ["Nombre", "Apellido", "Teléfono", "Correo", "Acepta promociones", "Cumpleaños", "Smoothie favorito", "Cómo nos conoció", "Sellos", "Smoothies comprados", "Última visita", "Registro"];
    const lines = results.map((r) =>
      [r.first_name, r.last_name, r.phone, r.email, r.marketing_opt_in ? "Sí" : "No", r.birthday, r.favorite, r.referral_source, r.balance, r.smoothies, r.last_visit, localDate(r.created_at, offsetHours(c.env))]
        .map(csvCell)
        .join(","),
    );
    const body = "﻿" + [header.join(","), ...lines].join("\n"); // BOM so Excel reads the accents
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="slou-clientas-${filter}-${localToday(c.env)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  });
}
