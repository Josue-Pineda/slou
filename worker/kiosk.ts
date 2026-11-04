import type { Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "./env";
import { endSession, requireRole } from "./auth";
import { now, randomToken, sha256, toSessionUser, USER_COLUMNS, type UserRow } from "./db";
import { classesBetween, kioskCheckIn, type BookingRow } from "./bookings";
import { localToday } from "./util";

const COOKIE = "slou_kiosk";
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").replace(/\s+/g, " ").trim();
const kiosk: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header("Cache-Control", "no-store");
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "not_authenticated" }, 401);
  const row = await c.env.DB.prepare(`SELECT ${USER_COLUMNS.split(", ").map((x) => `u.${x}`).join(", ")}
    FROM kiosk_sessions k JOIN users u ON u.id = k.user_id
    WHERE k.token_hash = ? AND k.expires_at > ? AND u.deleted_at IS NULL`).bind(await sha256(token), now()).first<UserRow>();
  if (!row) return c.json({ error: "not_authenticated" }, 401);
  const user = await toSessionUser(c.env, row);
  if (user.role !== "admin" && user.role !== "staff") return c.json({ error: "not_authenticated" }, 401);
  c.set("user", user);
  await next();
};

export function registerKioskRoutes(app: Hono<AppEnv>) {
  app.post("/staff/kiosk", requireRole("staff"), async (c) => {
    const { deviceId } = await c.req.json<{ deviceId?: string }>().catch(() => ({ deviceId: undefined }));
    const token = randomToken(), expires = new Date(Date.now() + 12 * 3_600_000);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM kiosk_sessions WHERE expires_at <= ?").bind(now()),
      c.env.DB.prepare("INSERT INTO kiosk_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(await sha256(token), c.get("user").id, expires.toISOString(), now()),
    ]);
    // Replace this device's privileged session; leaving the kiosk always needs a new login.
    await endSession(c, typeof deviceId === "string" ? deviceId : undefined);
    setCookie(c, COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Strict", path: "/", expires });
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true });
  });
  app.get("/kiosk", kiosk, (c) => c.json({ today: localToday(c.env), studioName: c.env.STUDIO_NAME }));
  app.post("/kiosk/close", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await c.env.DB.prepare("DELETE FROM kiosk_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });
  app.get("/kiosk/search", kiosk, async (c) => {
    const q = fold(c.req.query("q") ?? "");
    if (q.length < 2 || q.length > 80) return c.json({ bookings: [] });
    const today = localToday(c.env), classes = await classesBetween(c.env, today, today);
    const { results } = await c.env.DB.prepare(`SELECT b.id, b.class_time AS time, b.status,
      TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS name
      FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE b.class_date = ? AND b.status IN ('booked', 'attended') AND u.deleted_at IS NULL
      ORDER BY b.class_time, name`).bind(today).all<{ id: string; time: string; status: string; name: string }>();
    const bookings = results.filter((b) => q.split(" ").every((word) => fold(b.name).includes(word)))
      .flatMap((b) => { const k = classes.find((k) => k.time === b.time); return k ? [{ ...b, className: k.name, teacher: k.teacher }] : []; }).slice(0, 12);
    return c.json({ bookings });
  });
  app.post("/kiosk/bookings/:id/checkin", kiosk, async (c) => {
    const b = await c.env.DB.prepare("SELECT b.* FROM bookings b JOIN users u ON u.id = b.user_id WHERE b.id = ? AND u.deleted_at IS NULL")
      .bind(c.req.param("id")).first<BookingRow>();
    const today = localToday(c.env), classes = await classesBetween(c.env, today, today);
    if (!b || b.class_date !== today || !classes.some((k) => k.time === b.class_time)) return c.json({ error: "no_booking_now" }, 409);
    const ok = await kioskCheckIn(c, b);
    return ok ? c.json({ ok: true }) : c.json({ error: "cannot_change" }, 409);
  });
}
