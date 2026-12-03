import { fcmConfigured, fcmTo } from "./fcm";
import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { offsetHours } from "./util";
import { apnsConfigured, apnsTo } from "./apns";

// Class reminders as Web Push. The push carries no payload (no encryption to
// get wrong): the service worker wakes up, asks /api/me/reminder what to say,
// and shows it. Only the VAPID signature is needed, done with WebCrypto.

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

interface Jwk { kty: string; crv: string; d: string; x: string; y: string }
const jwkOf = (env: Env): Jwk | null => { try { return env.VAPID_PRIVATE_JWK ? JSON.parse(env.VAPID_PRIVATE_JWK) as Jwk : null; } catch { return null; } };

// The public key the browser needs to subscribe: 0x04 || x || y.
export function vapidPublicKey(env: Env) {
  const jwk = jwkOf(env);
  if (!jwk) return null;
  const x = fromB64url(jwk.x), y = fromB64url(jwk.y);
  const raw = new Uint8Array(65); raw[0] = 4; raw.set(x, 1); raw.set(y, 33);
  return b64url(raw);
}

async function vapidHeader(env: Env, endpoint: string) {
  const jwk = jwkOf(env)!;
  const key = await crypto.subtle.importKey("jwk", { ...jwk, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT ?? "mailto:slou.studio1216@gmail.com" })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return `vapid t=${unsigned}.${b64url(sig)}, k=${vapidPublicKey(env)}`;
}

// Reminds her on every device: Web Push, APNs and Android FCM.
export async function pushTo(env: Env, userId: string, bookingId?: string) {
  const web = await webPushTo(env, userId);
  const reminder = bookingId ? await reminderFor(env, userId, bookingId) : { title: "SLOU", body: "Las notificaciones de SLOU funcionan en este celular ✓", tab: "clases", kind: "test" as const };
  const ios = await apnsTo(env, userId, reminder);
  const android = await fcmTo(env, userId, reminder);
  return { sent: web.sent + ios.sent + android.sent, failed: web.failed + ios.failed + android.failed,
    configured: web.configured || apnsConfigured(env) || fcmConfigured(env), apns: apnsConfigured(env), fcm: fcmConfigured(env),
    androidSent: android.sent, androidFailed: android.failed };
}

// Only called after the conditional promotion has assigned a real reservation.
export async function pushPromotion(env: Env, userId: string, bookingId: string) {
  const notice = await promotionFor(env, userId, bookingId);
  if (!notice) return;
  const results = await Promise.all([webPushTo(env, userId), apnsTo(env, userId, notice), fcmTo(env, userId, notice)]);
  if (results.some((r) => r.sent > 0)) await env.DB.prepare("UPDATE bookings SET promotion_notified_at = ? WHERE id = ?").bind(now(), bookingId).run();
}
async function promotionFor(env: Env, userId: string, bookingId?: string) {
  const b = await env.DB.prepare(`SELECT id, class_date AS date, class_time AS time FROM bookings WHERE user_id = ?1 AND status = 'booked' AND promoted_at IS NOT NULL AND (?2 IS NULL OR id = ?2) AND (?2 IS NOT NULL OR promotion_notified_at IS NULL OR julianday(promotion_notified_at) > julianday('now', '-5 minutes')) AND class_date || ' ' || class_time > ?3 ORDER BY promoted_at DESC LIMIT 1`)
    .bind(userId, bookingId ?? null, localStamp(env)).first<{id: string; date: string; time: string}>();
  return b ? { title: "Ya tienes lugar", body: `Tu reserva del ${b.date} a las ${b.time} está confirmada.`, bookingId: b.id, kind: "promotion" as const, url: "/cuenta?tab=clases", tab: "clases" } : null;
}

// Sends an empty push to each of her browsers; dead subscriptions are removed.
async function webPushTo(env: Env, userId: string) {
  if (!jwkOf(env)) return { sent: 0, failed: 0, configured: false };
  const { results } = await env.DB.prepare("SELECT id, endpoint FROM push_subscriptions WHERE user_id = ?").bind(userId).all<{ id: string; endpoint: string }>();
  let sent = 0, failed = 0;
  for (const s of results) {
    const res = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidHeader(env, s.endpoint), TTL: "3600", Urgency: "high", "Content-Length": "0" } }).catch(() => null);
    if (res && res.status < 300) sent++;
    else {
      failed++;
      if (res && (res.status === 404 || res.status === 410)) await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(s.id).run();
    }
  }
  return { sent, failed, configured: true };
}

const localStamp = (env: Env, plusMinutes = 0) =>
  new Date(Date.now() + offsetHours(env) * 3_600_000 + plusMinutes * 60_000).toISOString().slice(0, 16).replace("T", " ");

// Cron (every 15 minutes): bookings that start within the reminder window and
// were not reminded yet, for clients who turned reminders on.
export async function sendReminders(env: Env) {
  const h = await env.DB.prepare("SELECT value FROM studio_settings WHERE key = 'reminder_hours'").first<{ value: string }>();
  const hours = Number(h?.value ?? 2);
  const from = localStamp(env), to = localStamp(env, hours * 60);
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.user_id AS userId FROM bookings b
     WHERE b.status = 'booked' AND b.reminded_at IS NULL AND b.class_date BETWEEN ?1 AND ?2
       AND (b.class_date || ' ' || b.class_time) > ?3 AND (b.class_date || ' ' || b.class_time) <= ?4
       AND (EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = b.user_id)
            OR EXISTS (SELECT 1 FROM apns_tokens t WHERE t.user_id = b.user_id)
            OR EXISTS (SELECT 1 FROM fcm_tokens f WHERE f.user_id = b.user_id))`,
  ).bind(from.slice(0, 10), to.slice(0, 10), from, to).all<{ id: string; userId: string }>();
  let sent = 0;
  for (const b of results) {
    // Claim before sending so overlapping cron invocations cannot both notify.
    const stamp = now();
    const claimed = await env.DB.prepare("UPDATE bookings SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL RETURNING id")
      .bind(stamp, b.id).first();
    if (!claimed) continue;
    let delivered = 0;
    try { delivered = (await pushTo(env, b.userId, b.id)).sent; }
    catch { console.log("Reminder delivery unavailable"); }
    sent += delivered;
    if (!delivered) await env.DB.prepare("UPDATE bookings SET reminded_at = NULL WHERE id = ? AND reminded_at = ?").bind(b.id, stamp).run();
  }
  return { due: results.length, sent };
}

// Public preview keeps its 3-hour window; cron targets a specific booking in the configured window.
async function reminderFor(env: Env, userId: string, bookingId?: string) {
  if (!bookingId) { const promoted = await promotionFor(env, userId); if (promoted) return promoted; }
  const b = await env.DB.prepare(
    `SELECT b.id, b.class_date AS date, b.class_time AS time, COALESCE(s.class_name, p.class_name, (SELECT name FROM class_types WHERE id = 'class-default')) AS name
     FROM bookings b LEFT JOIN class_schedule s ON s.id = b.schedule_id LEFT JOIN class_day_plan p ON p.id = b.day_plan_id
     WHERE b.user_id = ? AND (? IS NULL OR b.id = ?) AND b.status = 'booked' AND (b.class_date || ' ' || b.class_time) > ? AND (b.class_date || ' ' || b.class_time) <= ?
     ORDER BY b.class_date, b.class_time LIMIT 1`,
  ).bind(userId, bookingId ?? null, bookingId ?? null, localStamp(env), localStamp(env, bookingId ? 24 * 60 : 180)).first<{ id: string; date: string; time: string; name: string }>();
  if (!b) return { title: "SLOU", body: "Las notificaciones de SLOU funcionan en este celular ✓", kind: "test" as const, url: "/cuenta?tab=clases", tab: "clases" };
  const h = Number(b.time.slice(0, 2));
  return {
    title: `Tu clase de ${b.name} es a las ${h % 12 || 12}:${b.time.slice(3)} ${h < 12 ? "am" : "pm"}`,
    body: "Tu lugar está reservado. Si ya no puedes ir, cancela en la app para liberar tu lugar.",
    bookingId: b.id,
    kind: "reminder" as const,
    url: "/cuenta?tab=clases", tab: "clases",
  };
}

export function registerPushRoutes(app: Hono<AppEnv>) {
  const signedIn = requireRole("customer");
  app.get("/push/key", (c) => c.json({ key: vapidPublicKey(c.env) }));

  app.post("/me/push", signedIn, async (c) => {
    const b = await c.req.json<{ endpoint?: string; keys?: { p256dh?: string; auth?: string } }>();
    if (typeof b.endpoint !== "string" || !/^https:\/\//.test(b.endpoint) || !b.keys?.p256dh || !b.keys.auth) return c.json({ error: "invalid_subscription" }, 400);
    await c.env.DB.prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    ).bind(crypto.randomUUID(), c.get("user").id, b.endpoint, b.keys.p256dh, b.keys.auth, now()).run();
    return c.json({ ok: true });
  });

  app.post("/me/push/off", signedIn, async (c) => {
    const { endpoint } = await c.req.json<{ endpoint?: string }>();
    await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint ?? "", c.get("user").id).run();
    return c.json({ ok: true });
  });

  // What the notification says (the service worker asks; APNs carries it).
  app.get("/me/reminder", signedIn, async (c) => c.json(await reminderFor(c.env, c.get("user").id)));

  // The iOS app's device token, per phone; sandbox for Xcode builds.
  app.post("/me/push/ios", signedIn, async (c) => {
    const b = await c.req.json<{ token?: string; sandbox?: boolean }>();
    if (typeof b.token !== "string" || !/^[0-9a-f]{64,200}$/.test(b.token)) return c.json({ error: "invalid_token" }, 400);
    await c.env.DB.prepare(
      `INSERT INTO apns_tokens (id, user_id, token, sandbox, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, sandbox = excluded.sandbox`,
    ).bind(crypto.randomUUID(), c.get("user").id, b.token, b.sandbox ? 1 : 0, now()).run();
    return c.json({ ok: true, configured: apnsConfigured(c.env) });
  });

  app.post("/me/push/ios/off", signedIn, async (c) => {
    const { token } = await c.req.json<{ token?: string }>();
    await c.env.DB.prepare("DELETE FROM apns_tokens WHERE token = ? AND user_id = ?").bind(token ?? "", c.get("user").id).run();
    return c.json({ ok: true });
  });

  app.post("/me/push/android", signedIn, async (c) => {
    const b = await c.req.json<{ token?: string; deviceId?: string }>();
    if (typeof b.token !== "string" || !/^[A-Za-z0-9_:\-]{20,4096}$/.test(b.token)
      || typeof b.deviceId !== "string" || !/^[A-Za-z0-9-]{16,100}$/.test(b.deviceId)) return c.json({ error: "invalid_token" }, 400);
    const userId = c.get("user").id;
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM fcm_tokens WHERE (user_id = ? AND device_id = ?) OR token = ?").bind(userId, b.deviceId, b.token),
      c.env.DB.prepare("INSERT INTO fcm_tokens (token, user_id, device_id, updated_at) VALUES (?, ?, ?, ?)").bind(b.token, userId, b.deviceId, now()),
    ]);
    return c.json({ ok: true, configured: fcmConfigured(c.env) });
  });

  app.post("/me/push/android/off", signedIn, async (c) => {
    const b = await c.req.json<{ deviceId?: string }>();
    if (typeof b.deviceId !== "string") return c.json({ error: "invalid_token" }, 400);
    await c.env.DB.prepare("DELETE FROM fcm_tokens WHERE device_id = ? AND user_id = ?").bind(b.deviceId, c.get("user").id).run();
    return c.json({ ok: true });
  });

  // Runs the reminder sweep now (the cron does it every 15 minutes).
  app.post("/admin/push/run", requireRole("admin"), async (c) => c.json(await sendReminders(c.env)));

  // "Probar notificaciones": sends a push to the person's own devices now.
  app.post("/me/push/test", signedIn, async (c) => c.json(await pushTo(c.env, c.get("user").id)));
}
