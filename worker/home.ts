import { resolveClassType, validClassGroup } from "./class-catalogs";
import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { isDate, localToday, tz } from "./util";
import { autoExpenses, dueIn, monthTotals, OWED_SQL, payrollWeekBoard, settledIn, unconfirmedIn, recordClass, restoreClass, shiftMonth, voidClass } from "./finance";
import { STUDIO_BEDS } from "./rules";
import { now } from "./db";
import { followUps } from "./messages";
import { capReached } from "./platform-cap";

// Reception's day (today's classes, by timetable) and the home page with alerts.
// Reception sees who taught and how many came, never what a class pays.

const weekdayOf = (day: string) => ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = Monday
// Staff must still see a live slot when its regular teacher is inactive.
export const staffSlotOn = (date: string, weekday: string) => `s.weekday = ${weekday} AND (k.id IS NOT NULL OR (
  s.active = 1 AND (s.starts_on IS NULL OR s.starts_on <= ${date}) AND (s.ends_on IS NULL OR s.ends_on >= ${date})))`;

export function registerHomeRoutes(app: Hono<AppEnv>) {
  const staff = requireRole("staff");

  app.get("/staff/classes/day", staff, async (c) => {
    const q = c.req.query("date");
    const date = isDate(q) ? q : localToday(c.env);
    const db = c.env.DB;
    const [slots, planned, extras, teachers] = await db.batch([
      // Timetable slots of that weekday. teacherId is who gives it that day: the
      // saved change for the day if any, else the regular teacher.
      db.prepare(
        `SELECT s.id AS slotId, NULL AS planId, s.class_time AS time, COALESCE(o.teacher_id, s.teacher_id) AS teacherId,
                COALESCE(ot.name, t.name) AS teacher, s.teacher_id AS regularTeacherId, t.name AS regularTeacher, cs.name AS client, s.class_name AS className,
                k.id AS classId, k.people, k.cancelled, k.teacher_id AS taughtById, kt.name AS taughtBy,
                k.id IS NULL AND COALESCE(ot.active, t.active) = 0 AS needsTeacher
         FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id
         LEFT JOIN class_day_plan o ON o.schedule_id = s.id AND o.class_date = ?1 AND o.kind = 'override' AND o.voided_at IS NULL
         LEFT JOIN teachers ot ON ot.id = o.teacher_id
         LEFT JOIN income_sources cs ON cs.id = s.source_id
         LEFT JOIN teacher_classes k ON k.schedule_id = s.id AND k.class_date = ?1 AND k.voided_at IS NULL
         LEFT JOIN teachers kt ON kt.id = k.teacher_id
         WHERE ${staffSlotOn("?1", "?2")}
         ORDER BY s.class_time, t.name`,
      ).bind(date, weekdayOf(date)),
      // Extra classes added for that day only: shown in the grid like any slot.
      db.prepare(
        `SELECT NULL AS slotId, p.id AS planId, p.class_time AS time, p.teacher_id AS teacherId, t.name AS teacher,
                p.teacher_id AS regularTeacherId, t.name AS regularTeacher, cs.name AS client, p.class_name AS className,
                k.id AS classId, k.people, k.cancelled, k.teacher_id AS taughtById, kt.name AS taughtBy,
                k.id IS NULL AND t.active = 0 AS needsTeacher
         FROM class_day_plan p JOIN teachers t ON t.id = p.teacher_id
         LEFT JOIN income_sources cs ON cs.id = p.source_id
         LEFT JOIN teacher_classes k ON k.day_plan_id = p.id AND k.voided_at IS NULL
         LEFT JOIN teachers kt ON kt.id = k.teacher_id
         WHERE p.class_date = ?1 AND p.kind = 'extra' AND p.voided_at IS NULL`,
      ).bind(date),
      // Older extras recorded straight away (before planned extras existed).
      db.prepare(
        `SELECT k.id AS classId, k.class_time AS time, k.people, k.cancelled, k.teacher_id AS taughtById, t.name AS taughtBy
         FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
         WHERE k.class_date = ? AND k.schedule_id IS NULL AND k.day_plan_id IS NULL AND k.voided_at IS NULL ORDER BY k.class_time`,
      ).bind(date),
      db.prepare("SELECT id, name FROM teachers WHERE active = 1 ORDER BY name"),
    ]);
    const all = [...(slots.results as { time: string | null }[]), ...(planned.results as { time: string | null }[])].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
    return c.json({ date, today: localToday(c.env), beds: STUDIO_BEDS, slots: all, extras: extras.results, teachers: teachers.results });
  });

  // Who gives each upcoming slot that day, saved in one call ("Guardar cambios").
  // Choosing the regular teacher again removes the change.
  app.put("/staff/classes/day/teachers", staff, async (c) => {
    const b = await c.req.json<{ date?: string; changes?: { scheduleId?: string; teacherId?: string }[] }>();
    if (!isDate(b.date) || !Array.isArray(b.changes) || !b.changes.length || b.changes.length > 60) return c.json({ error: "invalid_date" }, 400);
    const changes = b.changes.filter((x) => typeof x.scheduleId === "string" && typeof x.teacherId === "string");
    const payload = JSON.stringify(changes);
    const db = c.env.DB;
    const at = now();
    const userId = c.get("user").id;
    const ok = await db.prepare(
      `SELECT COUNT(*) AS n FROM json_each(?1) j
       JOIN class_schedule s ON s.id = j.value ->> 'scheduleId'
       JOIN teachers t ON t.id = j.value ->> 'teacherId' AND t.active = 1`,
    ).bind(payload).first<{ n: number }>();
    if (ok?.n !== changes.length) return c.json({ error: "teacher_not_found" }, 404);
    await db.batch([
      db.prepare(
        `UPDATE class_day_plan SET voided_at = ?2 WHERE kind = 'override' AND class_date = ?3 AND voided_at IS NULL
           AND schedule_id IN (SELECT value ->> 'scheduleId' FROM json_each(?1))`,
      ).bind(payload, at, b.date),
      db.prepare(
        `INSERT INTO class_day_plan (id, kind, class_date, schedule_id, teacher_id, created_by, created_at)
         SELECT lower(hex(randomblob(16))), 'override', ?2, s.id, j.value ->> 'teacherId', ?3, ?4
         FROM json_each(?1) j JOIN class_schedule s ON s.id = j.value ->> 'scheduleId'
         WHERE s.teacher_id <> j.value ->> 'teacherId'`,
      ).bind(payload, b.date, userId, at),
    ]);
    return c.json({ ok: true, saved: changes.length });
  });

  // An extra class for one day: hour and teacher now, attendance when it happens.
  app.post("/staff/classes/extra", staff, async (c) => {
    const b = await c.req.json<{ date?: string; time?: string; teacherId?: string; sourceId?: string | null; classTypeId?: string }>();
    if (!isDate(b.date) || typeof b.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time)) return c.json({ error: "invalid_time" }, 400);
    const t = await c.env.DB.prepare("SELECT 1 FROM teachers WHERE id = ? AND active = 1").bind(b.teacherId ?? "").first();
    if (!t) return c.json({ error: "teacher_not_found" }, 404);
    const type = await resolveClassType(c.env, b.classTypeId);
    if (!type) return c.json({ error: "invalid_class_type" }, 400);
    if (!await validClassGroup(c.env, b.sourceId)) return c.json({ error: "source_not_found" }, 400);
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      "INSERT INTO class_day_plan (id, kind, class_date, class_time, teacher_id, source_id, created_by, created_at, class_type_id) VALUES (?, 'extra', ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, b.date, b.time, b.teacherId, b.sourceId ?? null, c.get("user").id, now(), type.id).run();
    return c.json({ id });
  });

  app.post("/staff/classes/extra/:id/void", staff, async (c) => {
    const res = await c.env.DB.prepare(
      `UPDATE class_day_plan SET voided_at = ? WHERE id = ? AND kind = 'extra' AND voided_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM teacher_classes k WHERE k.day_plan_id = class_day_plan.id AND k.voided_at IS NULL)`,
    ).bind(now(), c.req.param("id")).run();
    return res.meta.changes ? c.json({ ok: true }) : c.json({ error: "cannot_edit_class" }, 409);
  });

  app.post("/staff/classes", staff, async (c) => {
    const r = await recordClass(c, await c.req.json());
    if ("error" in r) return c.json({ error: r.error }, r.status);
    return c.json({ id: r.id }); // no pay for reception
  });

  app.post("/staff/classes/:id/void", staff, async (c) =>
    (await voidClass(c, c.req.param("id"), c.get("user").role === "admin")) ? c.json({ ok: true }) : c.json({ error: "cannot_edit_class" }, 403),
  );
  app.post("/staff/classes/:id/restore", staff, async (c) =>
    (await restoreClass(c, c.req.param("id"), c.get("user").role === "admin")) ? c.json({ ok: true }) : c.json({ error: "cannot_restore" }, 409),
  );

  // Everything the home screen shows, plus the alerts that would otherwise
  // wait until someone goes looking. Finance numbers only for admins.
  app.get("/staff/home", staff, async (c) => {
    const isAdmin = c.get("user").role === "admin";
    const today = localToday(c.env);
    const month = today.slice(0, 7);
    const prev = shiftMonth(month, -1);
    const off = tz(c.env);
    const nowTime = new Date(Date.now() + Number(off.split(" ")[0]) * 3_600_000).toISOString().slice(11, 16);
    const db = c.env.DB;
    const base = [
      db.prepare(
        `SELECT COUNT(*) AS sales, COALESCE(SUM(total_cents), 0) AS cents FROM sales
         WHERE voided_at IS NULL AND date(created_at, '${off}') = ?`,
      ).bind(today),
      db.prepare(
        // Timetable slots plus the extras planned for today, the same list reception sees.
        `SELECT COUNT(*) AS scheduled, SUM(recorded) AS recorded, SUM(CASE WHEN recorded = 0 AND time < ?1 THEN 1 ELSE 0 END) AS overdue
         FROM (
           SELECT s.class_time AS time, (k.id IS NOT NULL) AS recorded
           FROM class_schedule s
           LEFT JOIN teacher_classes k ON k.schedule_id = s.id AND k.class_date = ?2 AND k.voided_at IS NULL
           WHERE ${staffSlotOn("?2", "?3")}
           UNION ALL
           SELECT p.class_time, (k.id IS NOT NULL)
           FROM class_day_plan p LEFT JOIN teacher_classes k ON k.day_plan_id = p.id AND k.voided_at IS NULL
           WHERE p.kind = 'extra' AND p.class_date = ?2 AND p.voided_at IS NULL
         )`,
      ).bind(nowTime, today, weekdayOf(today)),
      db.prepare(
        `SELECT name, stock FROM (
           SELECT p.name, (SELECT COALESCE(SUM(qty), 0) FROM inventory_movements m WHERE m.product_id = p.id) AS stock
           FROM products p WHERE p.active = 1 AND p.track_stock = 1) WHERE stock <= 2 ORDER BY stock LIMIT 6`,
      ),
    ];
    const admin = isAdmin
      ? [
          db.prepare(`SELECT name, owed FROM (SELECT t.name, ${OWED_SQL} AS owed FROM teachers t WHERE t.active = 1) WHERE owed > 0 ORDER BY owed DESC`),
          db.prepare(
            `SELECT r.name, (SELECT amount_cents FROM expenses e WHERE e.recurring_id = r.id AND e.voided_at IS NULL ORDER BY e.period DESC LIMIT 1) AS lastCents
             FROM recurring_expenses r WHERE r.active = 1 AND ${dueIn("?1")}
               AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.recurring_id = r.id AND e.period = ?1 AND e.voided_at IS NULL)
             ORDER BY r.name`,
          ).bind(month),
          // Fixed costs with a deadline whose payment this month is not confirmed yet.
          db.prepare(
            `SELECT r.name, r.due_day AS dueDay, ${unconfirmedIn("?1")} AS unconfirmedId, COALESCE(
                (SELECT e.amount_cents FROM expenses e WHERE e.recurring_id = r.id AND e.period = ?1 AND e.voided_at IS NULL LIMIT 1), r.expected_cents) AS cents
             FROM recurring_expenses r WHERE r.active = 1 AND r.due_day IS NOT NULL AND ${dueIn("?1")} AND NOT ${settledIn("?1")}`,
          ).bind(month),
          // Platforms that paid two months ago but have nothing for last month yet:
          // no income entry and no invoice for it, the same records Ingresos counts.
          // An invoice still waiting to be collected is already registered.
          db.prepare(
            `SELECT s.name FROM income_sources s
             WHERE s.active = 1 AND s.kind = 'platform'
               AND EXISTS (SELECT 1 FROM income_entries e WHERE e.source_id = s.id AND e.voided_at IS NULL AND e.period = ?1)
               AND NOT EXISTS (SELECT 1 FROM income_entries e WHERE e.source_id = s.id AND e.voided_at IS NULL AND e.period = ?2)
               AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.source_id = s.id AND i.voided_at IS NULL AND i.period = ?2)
             ORDER BY s.name`,
          ).bind(shiftMonth(month, -2), prev),
        ]
      : [];
    if (isAdmin) await autoExpenses(c);
    const res = await db.batch([...base, ...admin]);
    const [sales, classes, lowStock] = res.map((r) => r.results);
    const k = classes[0] as { scheduled: number; recorded: number | null; overdue: number | null };

    type Alert = { tone: "warn" | "info"; text: string; href: string; action: string; post?: string };
    const alerts: Alert[] = [];
    if (k.overdue) alerts.push({ tone: "warn", text: `${k.overdue} ${k.overdue === 1 ? "clase de hoy ya pasó y no se ha registrado" : "clases de hoy ya pasaron y no se han registrado"}`, href: "/staff/clases", action: "Registrar" });
    // One alert per kind, not per item: a long list would push everything else off a phone screen.
    const list = (names: string[], max = 2) => (names.length <= max ? names.join(" y ") : `${names.slice(0, max).join(", ")} y ${names.length - max} más`);
    const low = lowStock as { name: string; stock: number }[];
    if (low.length) alerts.push({ tone: "info", text: `Inventario bajo: ${list(low.map((p) => `${p.name} (${Math.max(0, p.stock)})`))}`, href: "/staff/inventario", action: "Ver" });

    type HomePlatform = { name: string; visits: number; classes: number; basis: string; estimated: boolean; grossCents: number; netCents: number };
    let finance: { month: string; income: number; expenses: number; result: number; owed: number; fixedPending: { name: string; lastCents: number | null }[]; platforms: HomePlatform[] } | null = null;
    if (isAdmin) {
      const [owed, fixed, deadlines, missing] = res.slice(base.length).map((r) => r.results) as [
        { name: string; owed: number }[], { name: string; lastCents: number | null }[],
        { name: string; dueDay: number; unconfirmedId: string | null; cents: number | null }[], { name: string }[],
      ];
      const day = Number(today.slice(8));
      const pesos = (cents: number) => (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
      // From five days before the deadline until it is confirmed as paid.
      for (const d of deadlines.filter((d) => day >= d.dueDay - 5)) {
        alerts.push({
          tone: "warn",
          text: `${d.name}${d.cents ? ` de ${pesos(d.cents)}` : ""} ${day > d.dueDay ? `venció el día ${d.dueDay}` : day === d.dueDay ? "vence hoy" : `vence el día ${d.dueDay}`}`,
          href: `/admin/finanzas/gastos?mes=${month}`,
          // Booked by the app: confirm right here. Not booked yet: go register it.
          ...(d.unconfirmedId ? { action: "Ya se pagó", post: `/admin/finance/expenses/${d.unconfirmedId}/paid` } : { action: "Registrar pago" }),
        });
      }
      if (fixed.length && day >= 5) alerts.push({ tone: "warn", text: `Gastos fijos sin registrar este mes: ${fixed.map((f) => f.name).join(", ")}`, href: `/admin/finanzas/gastos?mes=${month}`, action: "Ir a gastos" });
      if (missing.length && day >= 5) alerts.push({ tone: "warn", text: `Sin registrar lo que pagó en el mes pasado: ${missing.map((m) => m.name).join(", ")}`, href: `/admin/finanzas/ingresos?mes=${prev}`, action: "Registrar" });
      const mxn = (cents: number) => (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
      // Same server rule as Nómina -> "Para pagar hoy": only announce teachers who have
      // reached their last planned class day of the week (or still owe from earlier weeks).
      const board = await payrollWeekBoard(db, today);
      const readyToPay = board.teachers
        .filter((r) => !r.partner && (r.payState === "overdue" || r.payState === "due_today" || r.payState === "today_last") && (r.pendingCents + r.earlierCents) > 0)
        .sort((a, b) => {
          if (a.payRank !== b.payRank) return a.payRank - b.payRank;
          if (a.payRank === 0 && a.lastClassDay !== b.lastClassDay) {
            if (!a.lastClassDay) return 1;
            if (!b.lastClassDay) return -1;
            return a.lastClassDay.localeCompare(b.lastClassDay);
          }
          return (b.pendingCents + b.earlierCents) - (a.pendingCents + a.earlierCents) || a.name.localeCompare(b.name, "es");
        });
      if (readyToPay.length) {
        alerts.push({
          tone: "info",
          text: `Por pagar a maestras: ${list(readyToPay.map((o) => `${o.name} ${mxn(o.pendingCents + o.earlierCents)}`), 3)}`,
          href: "/admin/pagos",
          action: "Pagar",
        });
      }
      // The same totals as Finanzas (Resumen, Ingresos, Gastos), never a second formula.
      const t = await monthTotals(c.env.DB, month, off);
      const order = ["fitpass", "totalpass", "wellhub", "fitune", "koltin"];
      const rank = (n: string) => { const i = order.indexOf(n.toLowerCase().replace(/\s+/g, "")); return i < 0 ? order.length : i; };
      // Each platform this month, gross and net, as the spreadsheet lists them.
      const platforms = t.platforms
        .filter((r) => r.visits || r.collectedCents || r.estimateCents || r.classes)
        .map((r) => ({ name: r.name, visits: r.visits, classes: r.classes, basis: r.basis, estimated: r.basis !== "collected" && r.estimateCents > 0, grossCents: r.collectedGrossCents + r.estimateGrossCents, netCents: r.collectedCents + r.estimateCents }))
        .sort((a, b) => rank(a.name) - rank(b.name));
      finance = { month, income: t.income.total, expenses: t.expenses.total, result: t.result, owed: owed.reduce((n, o) => n + o.owed, 0), fixedPending: fixed, platforms };
    }
    const insights = isAdmin ? await homeInsights(c.env.DB, today, off, finance!) : null;
    // Packages clients bought online today, and OXXO / SPEI payments still on their way.
    const online = await db.prepare(
      `SELECT (SELECT COUNT(*) FROM sales WHERE payment_method = 'stripe' AND voided_at IS NULL AND date(created_at, '${off}') = ?) AS today,
              (SELECT COALESCE(SUM(total_cents), 0) FROM sales WHERE payment_method = 'stripe' AND voided_at IS NULL AND date(created_at, '${off}') = ?) AS cents,
              (SELECT COUNT(*) FROM online_orders WHERE status = 'pending') AS pending`,
    ).bind(today, today).first<{ today: number; cents: number; pending: number }>();
    if (online?.today) {
      const pesos = (online.cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
      alerts.push({ tone: "info", text: `${online.today} ${online.today === 1 ? "compra en línea hoy" : "compras en línea hoy"} · ${pesos}`, href: "/staff/hoy", action: "Ver" });
    }
    if (online?.pending) alerts.push({ tone: "info", text: `${online.pending} ${online.pending === 1 ? "pago en línea espera" : "pagos en línea esperan"} confirmación de OXXO o SPEI`, href: "/staff/hoy", action: "Ver" });
    const pendingFollowUps = (await followUps(c.env)).length;
    if (pendingFollowUps) alerts.push({ tone: "info", text: `${pendingFollowUps} ${pendingFollowUps === 1 ? "clienta de First Time espera" : "clientas de First Time esperan"} su mensaje de seguimiento`, href: "/staff/mensajes", action: "Escribir" });
    // Platform clients who used every paid visit of the month (TotalPass pays 12):
    // the next ones are free for the studio, so offer her a studio package.
    const capped = await capReached(db, month);
    if (capped.length) {
      const byPlatform = [...new Set(capped.map((r) => r.platformName))];
      alerts.push({
        tone: "info",
        text: `${capped.length === 1 ? "Llegó" : "Llegaron"} al tope de ${byPlatform.join(" y ")} este mes (${capped[0].cap} visitas pagadas): ${list(capped.map((r) => `${r.name} (${r.visits})`))}. Ofrécele${capped.length === 1 ? "" : "s"} un paquete del estudio`,
        href: "/staff/clientas",
        action: "Ver clientas",
      });
    }

    // Birthdays today and in the next six days: clients, the team, and teachers ('MM-DD').
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i).slice(5));
    const marks = days.map(() => "?").join(", ");
    const bdays = await db.prepare(
      `SELECT name, birthday, who FROM (
         SELECT TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name, u.birthday,
                CASE WHEN EXISTS (SELECT 1 FROM staff_emails s WHERE lower(s.email) = lower(u.email)) THEN 'team' ELSE 'client' END AS who
         FROM users u WHERE u.deleted_at IS NULL AND u.birthday IN (${marks})
         UNION ALL
         SELECT name, birthday, 'teacher' FROM teachers WHERE active = 1 AND birthday IN (${marks})
       ) WHERE name <> '' LIMIT 60`,
    ).bind(...days, ...days).all<{ name: string; birthday: string; who: "client" | "team" | "teacher" }>();
    // A teacher who also has a team account shows once, as a teacher.
    const teachersNamed = new Set(bdays.results.filter((b) => b.who === "teacher").map((b) => b.name.toLowerCase()));
    const birthdays = bdays.results
      .filter((b) => b.who !== "team" || !teachersNamed.has(b.name.toLowerCase()))
      .map((b) => ({ name: b.name, who: b.who, inDays: days.indexOf(b.birthday) }))
      .sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));

    return c.json({
      today,
      birthdays,
      sales: sales[0],
      classes: { scheduled: k.scheduled, recorded: k.recorded ?? 0, overdue: k.overdue ?? 0 },
      alerts,
      finance,
      insights,
    });
  });
}

const PLATFORM_LABEL: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", courtesy: "Cortesía", classpass: "ClassPass", koltin: "Koltin" };
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const pct = (n: number) => `${Math.round(n)}\u00a0%`;

// The charts on the admin home, plus a few sentences that say what they mean,
// so the web and the app read the same thing.
async function homeInsights(db: D1Database, today: string, off: string, finance: { month: string; income: number; result: number }) {
  const month = finance.month;
  const from14 = addDays(today, -13), from30 = addDays(today, -29);
  const [incomeMix, salesMonth, expenseMix, teacherPay, days, visitsMix, occupancy, winBack] = (await db.batch([
    db.prepare(
      `SELECT s.name AS label, SUM(e.amount_cents) AS cents FROM income_entries e JOIN income_sources s ON s.id = e.source_id
       WHERE e.voided_at IS NULL AND e.period = ? GROUP BY s.id HAVING cents > 0 ORDER BY cents DESC`,
    ).bind(month),
    db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS cents FROM sales WHERE voided_at IS NULL AND strftime('%Y-%m', created_at, '${off}') = ?`).bind(month),
    db.prepare(
      `SELECT CASE WHEN kind = 'fixed' THEN 'Gastos fijos' ELSE COALESCE(NULLIF(category, ''), 'Otros gastos') END AS label, SUM(amount_cents) AS cents
       FROM expenses WHERE voided_at IS NULL AND period = ? GROUP BY label HAVING cents > 0 ORDER BY cents DESC`,
    ).bind(month),
    db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM teacher_payments WHERE voided_at IS NULL AND substr(paid_on, 1, 7) = ?").bind(month),
    db.prepare("SELECT class_date AS date, COUNT(*) AS visits FROM client_visits WHERE status = 'attended' AND class_date BETWEEN ? AND ? GROUP BY class_date").bind(from14, today),
    db.prepare(
      `SELECT COALESCE(platform, 'package') AS via, COUNT(*) AS visits FROM client_visits
       WHERE status = 'attended' AND substr(class_date, 1, 7) = ? GROUP BY via ORDER BY visits DESC`,
    ).bind(month),
    // Beds taken per hour over the last 30 days, from the classes recorded with a head count.
    db.prepare(
      `SELECT printf('%02d:00', CAST(class_time AS INTEGER)) AS label, COUNT(*) AS classes, ROUND(AVG(people), 1) AS avg
       FROM teacher_classes WHERE voided_at IS NULL AND cancelled = 0 AND people IS NOT NULL AND class_time IS NOT NULL
         AND class_date BETWEEN ? AND ? GROUP BY label ORDER BY label`,
    ).bind(from30, today),
    // Came in the 30 days before the last 30, and not since: the ones to invite back.
    db.prepare(
      `SELECT TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name FROM users u
       WHERE u.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM client_visits v WHERE v.user_id = u.id AND v.status = 'attended' AND v.class_date BETWEEN ?1 AND ?2)
         AND NOT EXISTS (SELECT 1 FROM client_visits v WHERE v.user_id = u.id AND v.status IN ('attended', 'booked') AND v.class_date >= ?3)
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.user_id = u.id AND b.status IN ('booked', 'attended') AND b.class_date >= ?3)
       ORDER BY name`,
    ).bind(addDays(today, -59), addDays(today, -30), from30),
  ])).map((r) => r.results) as [
    { label: string; cents: number }[], { cents: number }[], { label: string; cents: number }[], { cents: number }[],
    { date: string; visits: number }[], { via: string; visits: number }[], { label: string; classes: number; avg: number }[], { name: string }[],
  ];

  const income = [...incomeMix];
  if (salesMonth[0].cents > 0) income.push({ label: "Front Desk", cents: salesMonth[0].cents });
  income.sort((a, b) => b.cents - a.cents);
  const expenses = [...expenseMix];
  if (teacherPay[0].cents > 0) expenses.push({ label: "Maestras", cents: teacherPay[0].cents });
  expenses.sort((a, b) => b.cents - a.cents);

  const byDay = new Map(days.map((d) => [d.date, d.visits]));
  const week = Array.from({ length: 14 }, (_, i) => { const date = addDays(from14, i); return { date, visits: byDay.get(date) ?? 0 }; });
  const thisWeek = week.slice(7).reduce((n, d) => n + d.visits, 0);
  const lastWeek = week.slice(0, 7).reduce((n, d) => n + d.visits, 0);

  const highlights: string[] = [];
  if (thisWeek || lastWeek) {
    const change = lastWeek ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : null;
    highlights.push(`Últimos 7 días: ${thisWeek} ${thisWeek === 1 ? "visita" : "visitas"}${change === null ? "" : change === 0 ? ", igual que la semana anterior" : `, ${pct(Math.abs(change))} ${change > 0 ? "más" : "menos"} que la semana anterior`}.`);
  }
  const ranked = occupancy.filter((o) => o.classes >= 2).sort((a, b) => b.avg - a.avg);
  if (ranked.length) highlights.push(`Horario más lleno: ${ranked[0].label}, con ${ranked[0].avg} de ${STUDIO_BEDS} lugares reservados en promedio.`);
  if (ranked.length > 1) {
    const low = ranked[ranked.length - 1];
    if (low.avg < ranked[0].avg) highlights.push(`Horario más vacío: ${low.label}, con ${low.avg} de ${STUDIO_BEDS}.`);
  }
  const totalIn = income.reduce((n, r) => n + r.cents, 0);
  if (income.length && totalIn) highlights.push(`${income[0].label} aporta el ${pct((income[0].cents / totalIn) * 100)} de los ingresos del mes.`);
  if (finance.income > 0) highlights.push(`Margen del mes: ${pct((finance.result / finance.income) * 100)}.`);
  if (winBack.length) highlights.push(`${winBack.length} ${winBack.length === 1 ? "clienta vino el mes pasado y no ha vuelto" : "clientas vinieron el mes pasado y no han vuelto"} en 30 días.`);

  return {
    incomeMix: income,
    expenseMix: expenses,
    week,
    thisWeek,
    lastWeek,
    visitsMix: visitsMix.map((v) => ({ label: v.via === "package" ? "Paquete" : PLATFORM_LABEL[v.via] ?? v.via, visits: v.visits })),
    occupancy,
    beds: STUDIO_BEDS,
    winBack: { count: winBack.length, names: winBack.slice(0, 5).map((w) => w.name || "Clienta") },
    highlights,
  };
}
