import type { Context, MiddlewareHandler } from "hono";
import { getCookie, deleteCookie } from "hono/cookie";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppEnv, Role } from "./env";
import { now, randomToken, sha256, toSessionUser, USER_COLUMNS, type UserRow } from "./db";

const COOKIE = "slou_session";
// null means no fixed creation-time expiry; admin sessions still expire after
// ADMIN_IDLE_DAYS without activity, and logout/revocation/password reset drop any session.
export const SESSION_DAYS = { customer: null, admin: null, staff: 1, teacher: 30 } as const;
const ADMIN_IDLE_DAYS = 30;
const TOUCH_INTERVAL_MS = 15 * 60_000;
const PERMANENT = "9999-12-31T23:59:59.000Z";

function sessionCookie(c: Context<AppEnv>, token: string, expires: Date) {
  // Native cookie stores can retain year 9999. Browsers clamp it to 400 days,
  // so authenticated requests renew the cookie without renewing the server token.
  const secure = new URL(c.req.url).protocol === "https:" ? "; Secure" : "";
  c.header("Set-Cookie", `${COOKIE}=${token}; Path=/; Expires=${expires.toUTCString()}; HttpOnly; SameSite=Lax${secure}`, { append: true });
}

// Human-friendly device label derived from User-Agent (avoids storing raw UA strings).
export function describeDevice(ua: string | null | undefined): string {
  if (!ua) return "Navegador";
  if (/SLOU-iOS|CFNetwork/i.test(ua)) return "App iOS";
  if (/okhttp|SLOU-Android/i.test(ua)) return "App Android";
  const os = /iPhone/i.test(ua) ? "iPhone"
    : /iPad/i.test(ua) ? "iPad"
    : /Android/i.test(ua) ? "Android"
    : /Macintosh|Mac OS X/i.test(ua) ? "Mac"
    : /Windows/i.test(ua) ? "Windows"
    : /Linux/i.test(ua) ? "Linux"
    : "Dispositivo";
  const browser = /Edg\//i.test(ua) ? "Edge"
    : /CriOS|Chrome\//i.test(ua) && !/Edg\//i.test(ua) ? "Chrome"
    : /Firefox|FxiOS/i.test(ua) ? "Firefox"
    : /Safari\//i.test(ua) ? "Safari"
    : "";
  return browser ? `${os} · ${browser}` : os;
}

export async function currentSessionHash(c: Context<AppEnv>): Promise<string | null> {
  const token = getCookie(c, COOKIE);
  return token ? sha256(token) : null;
}

// Cached per isolate; jose refreshes the keys when Google rotates them.
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

// clientIds: the web client and, when set, the iOS app's client (its own OAuth client in Google Cloud).
export async function verifyGoogleCredential(credential: string, clientIds: string[]) {
  const { payload } = await jwtVerify(credential, googleKeys, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: clientIds,
  });
  if (!payload.sub || typeof payload.email !== "string" || payload.email_verified !== true) {
    throw new Error("Google account without a verified email");
  }
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    sub: payload.sub,
    email: payload.email,
    firstName: str(payload.given_name) ?? str(payload.name),
    lastName: str(payload.family_name),
    picture: str(payload.picture),
  };
}

export async function startSession(c: Context<AppEnv>, userId: string, days: number | null) {
  const token = randomToken();
  const expires = days === null ? new Date(PERMANENT) : new Date(Date.now() + days * 86_400_000);
  const stamp = now();
  const device = describeDevice(c.req.header("User-Agent"));
  const ip = c.req.header("CF-Connecting-IP") ?? null;
  await c.env.DB.prepare(
    "INSERT INTO sessions (token_hash, id, user_id, expires_at, created_at, user_agent, ip, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(await sha256(token), crypto.randomUUID(), userId, expires.toISOString(), stamp, device, ip, stamp).run();
  sessionCookie(c, token, expires);
}

// deviceId: the app signing out also drops its Face ID token for that device.
export async function endSession(c: Context<AppEnv>, deviceId?: string) {
  const token = getCookie(c, COOKIE);
  if (token) {
    const hash = await sha256(token);
    await c.env.DB.batch([
      ...(deviceId ? [c.env.DB.prepare("DELETE FROM device_tokens WHERE device_id = ? AND user_id = (SELECT user_id FROM sessions WHERE token_hash = ?)").bind(deviceId, hash)] : []),
      c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash),
    ]);
  }
  deleteCookie(c, COOKIE, { path: "/" });
}

const isLocalhost = (url: string) => ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
// The local-only shortcuts (staff login without Google, sign-in codes in the log).
export const devLoginEnabled = (c: { env: AppEnv["Bindings"]; req: { url: string } }) =>
  c.env.DEV_LOGIN === "true" && isLocalhost(c.req.url);

const RANK: Record<Role, number> = { customer: 0, teacher: 0, staff: 1, admin: 2 };

export function requireRole(min: Role): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, COOKIE);
    if (!token) return c.json({ error: "not_authenticated" }, 401);
    const hash = await sha256(token);
    const row = await c.env.DB.prepare(
      `SELECT s.id AS session_id, s.created_at AS session_created_at, s.expires_at AS session_expires_at, s.last_used_at AS session_last_used_at,
              ${USER_COLUMNS.split(", ").map((col) => `u.${col}`).join(", ")}
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.deleted_at IS NULL`,
    )
      .bind(hash, now())
      .first<UserRow & { session_id: string | null; session_created_at: string; session_expires_at: string; session_last_used_at: string | null }>();
    if (!row) return c.json({ error: "not_authenticated" }, 401);
    const user = await toSessionUser(c.env, row);
    const days = SESSION_DAYS[user.role];
    const created = Date.parse(row.session_created_at);
    if (days !== null && (!Number.isFinite(created) || Date.now() >= created + days * 86_400_000)) {
      await endSession(c);
      return c.json({ error: "not_authenticated" }, 401);
    }
    if (user.role === "admin") {
      const lastActivity = Date.parse(row.session_last_used_at ?? row.session_created_at);
      if (!Number.isFinite(lastActivity) || Date.now() >= lastActivity + ADMIN_IDLE_DAYS * 86_400_000) {
        await endSession(c);
        return c.json({ error: "not_authenticated" }, 401);
      }
    }
    const lastMs = row.session_last_used_at ? Date.parse(row.session_last_used_at) : 0;
    const needsTouch = !row.session_id || !Number.isFinite(lastMs) || Date.now() - lastMs > TOUCH_INTERVAL_MS;
    if (days === null) {
      if (row.session_expires_at !== PERMANENT) {
        await c.env.DB.prepare("UPDATE sessions SET expires_at = ?, last_used_at = ?, id = COALESCE(id, ?) WHERE token_hash = ?")
          .bind(PERMANENT, now(), crypto.randomUUID(), hash).run();
      } else if (needsTouch) {
        await c.env.DB.prepare("UPDATE sessions SET last_used_at = ?, id = COALESCE(id, ?) WHERE token_hash = ?")
          .bind(now(), crypto.randomUUID(), hash).run();
      }
      // Browsers cap persistent cookies; refresh during use. The server token remains revocable without an automatic expiry.
      sessionCookie(c, token, new Date(PERMANENT));
    } else if (needsTouch) {
      await c.env.DB.prepare("UPDATE sessions SET last_used_at = ?, id = COALESCE(id, ?) WHERE token_hash = ?")
        .bind(now(), crypto.randomUUID(), hash).run();
    }
    if (min === "teacher" ? user.role !== "teacher" : RANK[user.role] < RANK[min]) return c.json({ error: "forbidden" }, 403);
    c.set("user", user);
    await next();
  };
}

// State-changing requests must come from our own origin. Together with
// SameSite=Lax cookies this closes cross-site request forgery.
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  // Google's redirect sign-in posts from accounts.google.com; it carries its own
  // double-submit CSRF token instead (checked in the route).
  // The Fitune extension posts from chrome-extension://; it uses a bearer token, never cookies.
  // Stripe's webhook carries no Origin; its signature is checked in the route.
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && !c.req.path.endsWith("/auth/google/redirect") && !c.req.path.endsWith("/fitune/live") && !c.req.path.endsWith("/fitune/platform-checkins") && !c.req.path.endsWith("/fitune/sales") && !c.req.path.endsWith("/fitune/calendar-review") && !c.req.path.endsWith("/stripe/webhook")) {
    const origin = c.req.header("Origin");
    if (!origin || origin !== new URL(c.req.url).origin) return c.json({ error: "bad_origin" }, 403);
  }
  await next();
};
