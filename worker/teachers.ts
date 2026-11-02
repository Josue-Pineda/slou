import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { now, roleFor } from "./db";
import { classesBetween, setStatus } from "./bookings";
import { localToday, offsetHours } from "./util";
import { normalizeEmail } from "./validate";

// Studio wall time is authoritative; a device clock never opens a roster.
export function teacherOpensAt(env: Env, date: string, time: string) {
  return Date.parse(`${date}T${time}:00Z`) - offsetHours(env) * 3_600_000 - 15 * 60_000;
}

export function registerTeacherRoutes(app: Hono<AppEnv>) {
  const admin = requireRole("admin");
  const teacherOnly = requireRole("teacher");

  app.get("/admin/teacher-access", admin, async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT t.id, t.name, t.active, a.email FROM teachers t
       LEFT JOIN teacher_access a ON a.teacher_id = t.id ORDER BY t.active DESC, t.name`,
    ).all();
    return c.json({ teachers: results });
  });

  app.put("/admin/teacher-access/:id", admin, async (c) => {
    const { email } = await c.req.json<{ email?: string }>();
    const normalized = normalizeEmail(email);
    if (!normalized) return c.json({ error: "invalid_email" }, 400);
    const db = c.env.DB, id = c.req.param("id");
    if (!await db.prepare("SELECT id FROM teachers WHERE id = ? AND active = 1").bind(id).first()) return c.json({ error: "teacher_not_found" }, 404);
    const role = await roleFor(c.env, normalized);
    if (role === "staff" || role === "admin") return c.json({ error: "teacher_email_has_staff_access" }, 409);
    try {
      await db.prepare(
        `INSERT INTO teacher_access (teacher_id, email, added_by, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (teacher_id) DO UPDATE SET email = excluded.email, added_by = excluded.added_by, created_at = excluded.created_at`,
      ).bind(id, normalized, c.get("user").id, now()).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e))) return c.json({ error: "teacher_email_in_use" }, 409);
      throw e;
    }
    return c.json({ ok: true });
  });

  app.delete("/admin/teacher-access/:id", admin, async (c) => {
    await c.env.DB.prepare("DELETE FROM teacher_access WHERE teacher_id = ?").bind(c.req.param("id")).run();
    return c.json({ ok: true });
  });

  app.use("/teacher/*", teacherOnly, async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.get("/teacher/day", async (c) => {
    const db = c.env.DB;
    const teacher = await db.prepare(
      "SELECT t.id, t.name FROM teacher_access a JOIN teachers t ON t.id = a.teacher_id AND t.active = 1 WHERE a.email = ?",
    ).bind(c.get("user").email).first<{ id: string; name: string }>();
    if (!teacher) return c.json({ error: "forbidden" }, 403);
    const at = Date.now(), date = localToday(c.env);
    const classes = (await classesBetween(c.env, date, date)).filter((k) => k.teacherId === teacher.id);
    const open = classes.filter((k) => at >= teacherOpensAt(c.env, date, k.time)).map((k) => k.time);
    const { results } = await db.prepare(
      `SELECT b.id, b.class_time AS time, b.status, b.via, b.source, b.platform,
              TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name
       FROM bookings b JOIN users u ON u.id = b.user_id
       WHERE b.class_date = ? AND b.class_time IN (SELECT value FROM json_each(?))
         AND b.status IN ('booked', 'attended', 'no_show', 'waitlist')
       ORDER BY b.status = 'waitlist', name, b.created_at`,
    ).bind(date, JSON.stringify(open)).all<{ id: string; time: string; status: string; via: string; source: string; platform: string | null; name: string }>();
    const sync = await db.prepare("SELECT value FROM studio_settings WHERE key = 'fitune_live'").first<{ value: string }>();
    let fituneUpdatedAt: string | null = null;
    try { fituneUpdatedAt = sync ? JSON.parse(sync.value).at ?? null : null; } catch { /* A missing sync time never implies fresh data. */ }
    return c.json({
      date, serverNow: new Date(at).toISOString(), teacher: teacher.name, fituneUpdatedAt,
      classes: classes.map((k) => ({
        time: k.time, name: k.name, opensAt: new Date(teacherOpensAt(c.env, date, k.time)).toISOString(),
        available: open.includes(k.time), bookings: open.includes(k.time) ? results.filter((b) => b.time === k.time) : [],
      })),
    });
  });

  app.post("/teacher/bookings/:id/:action{checkin|noshow}", async (c) => {
    const db = c.env.DB;
    const b = await db.prepare("SELECT * FROM bookings WHERE id = ?").bind(c.req.param("id")).first<Parameters<typeof setStatus>[1]>();
    if (!b) return c.json({ error: "not_found" }, 404);
    const teacher = await db.prepare("SELECT teacher_id AS id FROM teacher_access WHERE email = ?").bind(c.get("user").email).first<{ id: string }>();
    const today = localToday(c.env);
    const assigned = b.class_date === today && teacher && (await classesBetween(c.env, today, today))
      .some((k) => k.time === b.class_time && k.teacherId === teacher.id);
    if (!assigned) return c.json({ error: "forbidden" }, 403);
    if (Date.now() < teacherOpensAt(c.env, today, b.class_time)) return c.json({ error: "teacher_roster_not_open" }, 403);
    if (!["booked", "attended", "no_show"].includes(b.status)) return c.json({ error: "cannot_change" }, 409);
    await setStatus(c, b, c.req.param("action") === "checkin" ? "attended" : "no_show");
    return c.json({ ok: true });
  });
}
