import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppEnv, Role } from "./env";
import { now, randomToken, sha256, toSessionUser, USER_COLUMNS, type UserRow } from "./db";

const COOKIE = "slou_session";
// Customers have nothing to log back in with, so their session is long.
// Staff sessions are shorter because they carry the power to stamp.
export const SESSION_DAYS = { customer: 365, staff: 30 } as const;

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

export async function startSession(c: Context<AppEnv>, userId: string, days: number) {
  const token = randomToken();
  const expires = new Date(Date.now() + days * 86_400_000);
  await c.env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, expires.toISOString())
    .run();
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    expires,
  });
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
    const row = await c.env.DB.prepare(
      `SELECT ${USER_COLUMNS.split(", ").map((col) => `u.${col}`).join(", ")}
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.deleted_at IS NULL`,
    )
      .bind(await sha256(token), now())
      .first<UserRow>();
    if (!row) return c.json({ error: "not_authenticated" }, 401);
    const user = await toSessionUser(c.env, row);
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
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && !c.req.path.endsWith("/auth/google/redirect") && !c.req.path.endsWith("/fitune/live") && !c.req.path.endsWith("/stripe/webhook")) {
    const origin = c.req.header("Origin");
    if (!origin || origin !== new URL(c.req.url).origin) return c.json({ error: "bad_origin" }, 403);
  }
  await next();
};
