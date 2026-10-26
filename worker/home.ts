import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { isDate, localToday, tz } from "./util";
import { autoExpenses, dueIn, OWED_SQL, settledIn, unconfirmedIn, recordClass, restoreClass, shiftMonth, voidClass } from "./finance";
import { STAMPS_PER_REWARD } from "./rules";
import { followUps } from "./messages";

// Reception's day (today's classes, by timetable) and the home page with alerts.
// Reception sees who taught and how many came, never what a class pays.

const weekdayOf = (day: string) => ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = Monday

export function registerHomeRoutes(app: Hono<AppEnv>) {
  const staff = requireRole("staff");

  app.get("/staff/classes/day", staff, async (c) => {
    const q = c.req.query("date");
    const date = isDate(q) ? q : localToday(c.env);
    const db = c.env.DB;
    const [slots, extras, teachers] = await db.batch([
      db.prepare(
        `SELECT s.id AS slotId, s.class_time AS time, s.teacher_id AS teacherId, t.name AS teacher, cs.name AS client,
                k.id AS classId, k.people, k.cancelled, k.teacher_id AS taughtById, kt.name AS taughtBy
         FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id
         LEFT JOIN income_sources cs ON cs.id = s.source_id
         LEFT JOIN teacher_classes k ON k.schedule_id = s.id AND k.class_date = ?1 AND k.voided_at IS NULL
         LEFT JOIN teachers kt ON kt.id = k.teacher_id
         WHERE s.weekday = ?2 AND (s.active = 1 OR k.id IS NOT NULL) AND (t.active = 1 OR k.id IS NOT NULL)
         ORDER BY s.class_time, t.name`,
      ).bind(date, weekdayOf(date)),
      db.prepare(
        `SELECT k.id AS classId, k.class_time AS time, k.people, k.cancelled, k.teacher_id AS taughtById, t.name AS taughtBy
         FROM teacher_classes k JOIN teachers t ON t.id = k.teacher_id
         WHERE k.class_date = ? AND k.schedule_id IS NULL AND k.voided_at IS NULL ORDER BY k.class_time`,
      ).bind(date),
      db.prepare("SELECT id, name FROM teachers WHERE active = 1 ORDER BY name"),
    ]);
    return c.json({ date, today: localToday(c.env), slots: slots.results, extras: extras.results, teachers: teachers.results });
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
        `SELECT COUNT(*) AS scheduled,
                SUM(CASE WHEN k.id IS NOT NULL THEN 1 ELSE 0 END) AS recorded,
                SUM(CASE WHEN k.id IS NULL AND s.class_time < ? THEN 1 ELSE 0 END) AS overdue
         FROM class_schedule s JOIN teachers t ON t.id = s.teacher_id AND t.active = 1
         LEFT JOIN teacher_classes k ON k.schedule_id = s.id AND k.class_date = ? AND k.voided_at IS NULL
         WHERE s.active = 1 AND s.weekday = ?`,
      ).bind(nowTime, today, weekdayOf(today)),
      db.prepare(
        `SELECT name, stock FROM (
           SELECT p.name, (SELECT COALESCE(SUM(qty), 0) FROM inventory_movements m WHERE m.product_id = p.id) AS stock
           FROM products p WHERE p.active = 1 AND p.track_stock = 1) WHERE stock <= 2 ORDER BY stock LIMIT 6`,
      ),
      db.prepare(
        `SELECT COUNT(*) AS n FROM (SELECT u.id FROM users u JOIN stamp_events e ON e.user_id = u.id
         WHERE u.phone IS NOT NULL AND u.deleted_at IS NULL GROUP BY u.id HAVING SUM(e.qty) >= ${STAMPS_PER_REWARD})`,
      ),
    ];
    const admin = isAdmin
      ? [
          db.prepare(
            `SELECT (SELECT COALESCE(SUM(amount_cents), 0) FROM income_entries WHERE voided_at IS NULL AND period = ?1)
                  + (SELECT COALESCE(SUM(total_cents), 0) FROM sales WHERE voided_at IS NULL AND strftime('%Y-%m', created_at, '${off}') = ?1) AS income,
                    (SELECT COALESCE(SUM(amount_cents), 0) FROM teacher_payments WHERE voided_at IS NULL AND substr(paid_on, 1, 7) = ?1)
                  + (SELECT COALESCE(SUM(amount_cents), 0) FROM expenses WHERE voided_at IS NULL AND period = ?1) AS expenses`,
          ).bind(month),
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
          // Platforms that paid two months ago but have nothing for last month yet.
          db.prepare(
            `SELECT s.name FROM income_sources s
             WHERE s.active = 1 AND s.kind = 'platform'
               AND EXISTS (SELECT 1 FROM income_entries e WHERE e.source_id = s.id AND e.voided_at IS NULL AND e.period = ?)
               AND NOT EXISTS (SELECT 1 FROM income_entries e WHERE e.source_id = s.id AND e.voided_at IS NULL AND e.period = ?)
             ORDER BY s.name`,
          ).bind(shiftMonth(month, -2), prev),
        ]
      : [];
    if (isAdmin) await autoExpenses(c);
    const res = await db.batch([...base, ...admin]);
    const [sales, classes, lowStock, rewards] = res.map((r) => r.results);
    const k = classes[0] as { scheduled: number; recorded: number | null; overdue: number | null };

    type Alert = { tone: "warn" | "info"; text: string; href: string; action: string; post?: string };
    const alerts: Alert[] = [];
    if (k.overdue) alerts.push({ tone: "warn", text: `${k.overdue} ${k.overdue === 1 ? "clase de hoy ya pasó y no se ha registrado" : "clases de hoy ya pasaron y no se han registrado"}`, href: "/staff/clases", action: "Registrar" });
    // One alert per kind, not per item: a long list would push everything else off a phone screen.
    const list = (names: string[], max = 2) => (names.length <= max ? names.join(" y ") : `${names.slice(0, max).join(", ")} y ${names.length - max} más`);
    const low = lowStock as { name: string; stock: number }[];
    if (low.length) alerts.push({ tone: "info", text: `Inventario bajo: ${list(low.map((p) => `${p.name} (${Math.max(0, p.stock)})`))}`, href: "/staff/inventario", action: "Ver" });

    let finance = null;
    if (isAdmin) {
      const [money, owed, fixed, deadlines, missing] = res.slice(base.length).map((r) => r.results) as [
        { income: number; expenses: number }[], { name: string; owed: number }[], { name: string; lastCents: number | null }[],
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
      if (owed.length) alerts.push({ tone: "info", text: `Por pagar a maestras: ${list(owed.map((o) => `${o.name} ${mxn(o.owed)}`), 3)}`, href: "/admin/pagos", action: "Pagar" });
      finance = { month, income: money[0].income, expenses: money[0].expenses, result: money[0].income - money[0].expenses, owed: owed.reduce((n, o) => n + o.owed, 0), fixedPending: fixed };
    }
    const pendingFollowUps = (await followUps(c.env)).length;
    if (pendingFollowUps) alerts.push({ tone: "info", text: `${pendingFollowUps} ${pendingFollowUps === 1 ? "clienta de First Time espera" : "clientas de First Time esperan"} su mensaje de seguimiento`, href: "/staff/mensajes", action: "Escribir" });
    const rewardsPending = (rewards[0] as { n: number }).n;
    if (rewardsPending) alerts.push({ tone: "info", text: `${rewardsPending} ${rewardsPending === 1 ? "clienta tiene" : "clientas tienen"} un smoothie gratis por canjear`, href: isAdmin ? "/admin/clientas?filtro=premio" : "/staff/clientas?filtro=premio", action: "Canjear" });

    return c.json({
      today,
      sales: sales[0],
      classes: { scheduled: k.scheduled, recorded: k.recorded ?? 0, overdue: k.overdue ?? 0 },
      alerts,
      finance,
    });
  });
}
