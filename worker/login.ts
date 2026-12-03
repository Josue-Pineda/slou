import type { Context, Hono } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppEnv } from "./env";
import { currentSessionHash, devLoginEnabled, requireRole, SESSION_DAYS, startSession, verifyGoogleCredential } from "./auth";
import { now, randomToken, roleFor, sha256, toSessionUser, upsertGoogleUser, USER_COLUMNS, type UserRow } from "./db";
import { isHuman } from "./human";
import { emailCodeEnabled, sendEmailCode } from "./email";
import { phoneCodeEnabled, sendWhatsAppCode } from "./whatsapp";
import { hashPassword, validPassword, verifyPassword } from "./password";
import { cleanName, normalizeEmail, normalizePhone, REFERRAL_SOURCES } from "./validate";

// One "Entrar" for everyone: a 6-digit code by email or phone, Google, or Sign
// in with Apple. Each door proves an email or a phone; that proof opens the
// account it belongs to (one person, one account). A proof with no account
// yet gets a ticket to complete her profile once (name, phone, privacy).
// Staff are still whoever ADMIN_EMAILS / staff_emails list, once the email is proven.

const CODE_MINUTES = 10;
const CODE_TRIES = 5;
const TICKET_MINUTES = 30;
const DEVICE_DAYS = 90;
// Sends allowed: per address or phone, and per IP.
const LIMITS = { targetPer10Min: 3, targetPerDay: 10, ipPerHour: 20 };

const appleKeys = createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"));
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const later = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const sixDigits = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// What is switched on, for /config: the screens only show these.
export function loginOptions(c: Context<AppEnv>) {
  const env = c.env, dev = devLoginEnabled(c);
  return {
    email: dev || emailCodeEnabled(env),
    password: dev || emailCodeEnabled(env),
    phone: phoneCodeEnabled(env) ? "whatsapp" : dev ? "dev" : null,
    google: !!env.GOOGLE_CLIENT_ID,
    apple: list(env.APPLE_CLIENT_IDS).length > 0,
    appleWebClientId: env.APPLE_WEB_CLIENT_ID && list(env.APPLE_CLIENT_IDS).includes(env.APPLE_WEB_CLIENT_ID) ? env.APPLE_WEB_CLIENT_ID : null,
  };
}

// ---------- who a proof belongs to ----------

type Proof =
  | { kind: "email"; email: string; firstName?: string | null; lastName?: string | null; photo?: string | null }
  | { kind: "phone"; phone: string }
  | { kind: "google"; sub: string; email: string; firstName: string | null; lastName: string | null; photo: string | null }
  | { kind: "apple"; sub: string; email: string | null; firstName: string | null; lastName: string | null };

const COMPLETE = "privacy_accepted_at IS NOT NULL AND phone IS NOT NULL AND first_name IS NOT NULL";
type Found = UserRow & { complete: number };

async function session(c: Context<AppEnv>, row: UserRow) {
  const user = await toSessionUser(c.env, row);
  await startSession(c, row.id, SESSION_DAYS[user.role]);
  return c.json({ user });
}

// Staff keep their own row (no phone, never a card), keyed by google_sub; one
// made from an email code gets "email:<address>" until she uses Google.
async function staffSession(c: Context<AppEnv>, email: string, p: { sub?: string; firstName?: string | null; lastName?: string | null; photo?: string | null }) {
  const db = c.env.DB;
  const existing = await db.prepare(
    `SELECT ${USER_COLUMNS} FROM users WHERE email = ? AND phone IS NULL AND google_sub IS NOT NULL AND deleted_at IS NULL
     ORDER BY google_sub LIKE 'email:%' LIMIT 1`,
  ).bind(email).first<UserRow>();
  if (existing && (!p.sub || existing.google_sub === p.sub || existing.google_sub!.startsWith("email:"))) {
    const row = await db.prepare(
      `UPDATE users SET google_sub = COALESCE(?, google_sub), email_verified_at = COALESCE(email_verified_at, ?),
         first_name = COALESCE(first_name, ?), last_name = COALESCE(last_name, ?), photo_url = COALESCE(?, photo_url)
       WHERE id = ? RETURNING ${USER_COLUMNS}`,
    ).bind(p.sub ?? null, now(), p.firstName ?? null, p.lastName ?? null, p.photo ?? null, existing.id).first<UserRow>();
    return session(c, row!);
  }
  const row = await upsertGoogleUser(c.env, { sub: p.sub ?? `email:${email}`, email, firstName: p.firstName ?? email.split("@")[0], lastName: p.lastName ?? null, picture: p.photo ?? null });
  return session(c, row);
}

export async function signInWith(c: Context<AppEnv>, proof: Proof) {
  const db = c.env.DB;
  const email = proof.kind === "phone" ? null : proof.email;
  if (email && (await roleFor(c.env, email)) !== "customer") {
    return staffSession(c, email, { sub: proof.kind === "google" ? proof.sub : undefined, firstName: "firstName" in proof ? proof.firstName : null, lastName: "lastName" in proof ? proof.lastName : null, photo: proof.kind === "google" ? proof.photo : null });
  }
  // Her card: by Apple id, then by the proven email or phone. Staff rows (google_sub) are not cards.
  const cols = `${USER_COLUMNS}, (${COMPLETE}) AS complete`;
  let row: Found | null = null;
  if (proof.kind === "apple") row = await db.prepare(`SELECT ${cols} FROM users WHERE apple_sub = ? AND deleted_at IS NULL`).bind(proof.sub).first<Found>();
  if (!row && email) {
    row = await db.prepare(`SELECT ${cols} FROM users WHERE email = ? AND google_sub IS NULL AND deleted_at IS NULL ORDER BY phone IS NULL, created_at LIMIT 1`)
      .bind(email).first<Found>();
  }
  if (!row && proof.kind === "phone") row = await db.prepare(`SELECT ${cols} FROM users WHERE phone = ? AND deleted_at IS NULL`).bind(proof.phone).first<Found>();

  if (row) {
    // What she just proved is recorded on her account.
    await db.prepare(
      `UPDATE users SET email_verified_at = CASE WHEN ?1 IS NOT NULL AND email = ?1 THEN COALESCE(email_verified_at, ?3) ELSE email_verified_at END,
         phone_status = CASE WHEN ?2 IS NOT NULL AND phone = ?2 THEN 'verified' ELSE phone_status END,
         phone_checked_at = CASE WHEN ?2 IS NOT NULL AND phone = ?2 THEN ?3 ELSE phone_checked_at END,
         apple_sub = COALESCE(apple_sub, ?4)
       WHERE id = ?5`,
    ).bind(email, proof.kind === "phone" ? proof.phone : null, now(), proof.kind === "apple" ? proof.sub : null, row.id).run();
    if (row.complete) return session(c, { ...row, email_verified_at: row.email_verified_at ?? (email === row.email ? now() : null) });
  }
  // New, or an imported contact who never accepted the privacy notice: one ticket to finish.
  const ticket = randomToken();
  const names = proof.kind === "google" || proof.kind === "apple" || proof.kind === "email" ? proof : null;
  await db.prepare(
    `INSERT INTO login_tickets (token_hash, user_id, email, phone, google_sub, apple_sub, first_name, last_name, photo_url, created_at, expires_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    await sha256(ticket), row?.id ?? null, email, proof.kind === "phone" ? proof.phone : null, proof.kind === "apple" ? proof.sub : null,
    names?.firstName ?? row?.first_name ?? null, names?.lastName ?? row?.last_name ?? null, proof.kind === "google" ? proof.photo : null, now(), later(TICKET_MINUTES),
  ).run();
  return c.json({
    needsProfile: true, ticket,
    // What the form already knows; the proven one is shown, not asked.
    profile: {
      email: email ?? row?.email ?? null, emailVerified: !!email,
      phone: proof.kind === "phone" ? proof.phone : row?.phone ?? null, phoneVerified: proof.kind === "phone",
      firstName: names?.firstName ?? row?.first_name ?? null, lastName: names?.lastName ?? row?.last_name ?? null,
    },
  });
}

// ---------- routes ----------

export function registerLoginRoutes(app: Hono<AppEnv>) {
  app.post("/auth/password", async (c) => {
    if (!loginOptions(c).password) return c.json({ error: "channel_off" }, 404);
    const b = await c.req.json<{ email?: unknown; password?: unknown }>();
    const email = normalizeEmail(b.email);
    if (!email || typeof b.password !== "string" || [...b.password].length > 128) return c.json({ error: "invalid_password_login" }, 401);
    const db = c.env.DB;
    const window = Math.floor(Date.now() / 900_000);
    const ip = c.req.header("CF-Connecting-IP") ?? "local";
    // Atomic counters cap parallel attempts before any expensive derivation.
    for (const [key, limit] of [[`email:${email}`, 10], [`ip:${ip}`, 50]] as const) {
      const bucket = `${window}:${await sha256(key)}`;
      const count = await db.prepare(`INSERT INTO password_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
        ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`)
        .bind(bucket, later(30)).first<{ attempts: number }>();
      if (!count || count.attempts > limit) return c.json({ error: "too_many_attempts" }, 429);
    }
    await db.prepare("DELETE FROM password_attempts WHERE expires_at < ?").bind(now()).run();
    const credential = await db.prepare("SELECT password_hash FROM password_credentials WHERE email = ?").bind(email).first<{ password_hash: string }>();
    if (!await verifyPassword(b.password, credential?.password_hash ?? null)) return c.json({ error: "invalid_password_login" }, 401);
    return signInWith(c, { kind: "email", email });
  });

  // Sends a code. The answer never says whether an account exists.
  app.post("/auth/code/send", async (c) => {
    const b = await c.req.json<{ channel?: string; to?: string; turnstileToken?: string; appAttest?: unknown; playIntegrity?: unknown }>();
    const opts = loginOptions(c);
    const channel = b.channel === "phone" ? "phone" : "email";
    if (channel === "email" ? !opts.email : !opts.phone) return c.json({ error: "channel_off" }, 404);
    const target = channel === "email" ? normalizeEmail(b.to) : normalizePhone(b.to);
    if (!target) return c.json({ error: channel === "email" ? "invalid_email" : "invalid_phone" }, 400);
    if (!(await isHuman(c, b))) return c.json({ error: "bot_check_failed" }, 400);
    const ip = c.req.header("CF-Connecting-IP") ?? null;
    const db = c.env.DB;
    const counts = await db.prepare(
      `SELECT (SELECT COUNT(*) FROM login_codes WHERE target = ?1 AND created_at >= ?2) AS recent,
              (SELECT COUNT(*) FROM login_codes WHERE target = ?1 AND created_at >= ?3) AS day,
              (SELECT COUNT(*) FROM login_codes WHERE ?4 IS NOT NULL AND ip = ?4 AND created_at >= ?5) AS fromIp`,
    ).bind(target, minutesAgo(10), minutesAgo(24 * 60), ip, minutesAgo(60)).first<{ recent: number; day: number; fromIp: number }>();
    if (counts && (counts.recent >= LIMITS.targetPer10Min || counts.day >= LIMITS.targetPerDay || counts.fromIp >= LIMITS.ipPerHour)) {
      return c.json({ error: "too_many_codes" }, 429);
    }
    const id = crypto.randomUUID(), code = sixDigits();
    await db.batch([
      db.prepare("DELETE FROM login_codes WHERE created_at < ?").bind(minutesAgo(48 * 60)),
      db.prepare("INSERT INTO login_codes (id, channel, target, code_hash, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, channel, target, await sha256(`${id}:${code}`), ip, now(), later(CODE_MINUTES)),
    ]);
    if (devLoginEnabled(c) && (channel === "email" ? !emailCodeEnabled(c.env) : opts.phone === "dev")) {
      console.log(`[dev] sign-in code for ${target}: ${code}`);
      return c.json({ ok: true, channel, devCode: code });
    }
    try {
      if (channel === "email") await sendEmailCode(c.env, target, code, CODE_MINUTES);
      else await sendWhatsAppCode(c.env, target, code);
    } catch (e) {
      console.log("sign-in code not sent:", channel, String(e));
      await db.prepare("DELETE FROM login_codes WHERE id = ?").bind(id).run();
      return c.json({ error: "send_failed" }, 502);
    }
    return c.json({ ok: true, channel });
  });

  app.post("/auth/code/verify", async (c) => {
    const b = await c.req.json<{ channel?: string; to?: string; code?: string; newPassword?: unknown }>();
    const channel = b.channel === "phone" ? "phone" : "email";
    const target = channel === "email" ? normalizeEmail(b.to) : normalizePhone(b.to);
    const code = typeof b.code === "string" ? b.code.replace(/\D/g, "") : "";
    if (!target || code.length !== 6) return c.json({ error: "invalid_code" }, 400);
    if (b.newPassword !== undefined && (channel !== "email" || !validPassword(b.newPassword))) return c.json({ error: "invalid_new_password" }, 400);
    const db = c.env.DB;
    const row = await db.prepare(
      "SELECT id, code_hash AS hash, attempts FROM login_codes WHERE target = ? AND channel = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
    ).bind(target, channel, now()).first<{ id: string; hash: string | null; attempts: number }>();
    if (!row?.hash) return c.json({ error: "code_expired" }, 410);
    if (row.attempts >= CODE_TRIES) return c.json({ error: "too_many_attempts" }, 429);
    // Count the try before checking it, so parallel guesses can't share one.
    const counted = await db.prepare("UPDATE login_codes SET attempts = attempts + 1 WHERE id = ? AND attempts < ? RETURNING attempts").bind(row.id, CODE_TRIES).first();
    if (!counted) return c.json({ error: "too_many_attempts" }, 429);
    const ok = (await sha256(`${row.id}:${code}`)) === row.hash;
    if (!ok) return c.json({ error: "invalid_code" }, 400);
    const passwordHash = b.newPassword === undefined ? null : await hashPassword(b.newPassword as string);
    const used = await db.prepare("UPDATE login_codes SET used_at = ? WHERE target = ? AND used_at IS NULL").bind(now(), target).run();
    if (!used.meta.changes) return c.json({ error: "code_expired" }, 410);
    if (passwordHash) {
      await db.batch([
        db.prepare("INSERT INTO password_credentials (email, password_hash, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at").bind(target, passwordHash, now()),
        ...["sessions", "device_tokens", "fcm_tokens"].map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id IN (SELECT id FROM users WHERE email = ?)`).bind(target)),
      ]);
    }
    return signInWith(c, channel === "email" ? { kind: "email", email: target } : { kind: "phone", phone: target });
  });

  // Google for everyone now: staff to their own row, clients to their card.
  app.post("/auth/google", async (c) => {
    if (!c.env.GOOGLE_CLIENT_ID) return c.json({ error: "google_not_configured" }, 503);
    const { credential } = await c.req.json<{ credential?: string }>();
    if (!credential) return c.json({ error: "missing_credential" }, 400);
    let p;
    try {
      p = await verifyGoogleCredential(credential, [c.env.GOOGLE_CLIENT_ID, c.env.GOOGLE_IOS_CLIENT_ID].filter((v): v is string => Boolean(v)));
    } catch {
      return c.json({ error: "invalid_credential" }, 401);
    }
    return signInWith(c, { kind: "google", sub: p.sub, email: p.email.toLowerCase(), firstName: p.firstName, lastName: p.lastName, photo: p.picture });
  });

  // Sign in with Apple: the identity token from the app (AuthenticationServices)
  // or the web (Apple JS popup). Apple sends her name only the first time, so the
  // client passes it along.
  app.post("/auth/apple", async (c) => {
    const audiences = list(c.env.APPLE_CLIENT_IDS);
    if (!audiences.length) return c.json({ error: "apple_not_configured" }, 503);
    const b = await c.req.json<{ identityToken?: string; firstName?: string; lastName?: string }>();
    if (!b.identityToken) return c.json({ error: "missing_credential" }, 400);
    let payload;
    try {
      ({ payload } = await jwtVerify(b.identityToken, appleKeys, { issuer: "https://appleid.apple.com", audience: audiences }));
    } catch {
      return c.json({ error: "invalid_credential" }, 401);
    }
    if (!payload.sub) return c.json({ error: "invalid_credential" }, 401);
    const verified = payload.email_verified === true || payload.email_verified === "true";
    const email = verified ? normalizeEmail(payload.email) : null;
    return signInWith(c, { kind: "apple", sub: payload.sub, email, firstName: cleanName(b.firstName), lastName: cleanName(b.lastName) });
  });

  // She finishes her profile once: name, the phone or email she did not prove, privacy.
  app.post("/auth/complete", async (c) => {
    const b = await c.req.json<{
      ticket?: string; firstName?: string; lastName?: string; phone?: string; email?: string;
      privacyAccepted?: boolean; marketingOptIn?: boolean; birthday?: string | null; referralSource?: string | null;
    }>();
    const db = c.env.DB;
    const t = b.ticket
      ? await db.prepare("DELETE FROM login_tickets WHERE token_hash = ? AND expires_at > ? RETURNING *").bind(await sha256(b.ticket), now())
          .first<{ user_id: string | null; email: string | null; phone: string | null; apple_sub: string | null; photo_url: string | null }>()
      : null;
    if (!t) return c.json({ error: "ticket_expired" }, 410);
    const firstName = cleanName(b.firstName), lastName = cleanName(b.lastName);
    const phone = t.phone ?? normalizePhone(b.phone);
    const email = t.email ?? normalizeEmail(b.email);
    // A rejected form puts the ticket back so she can fix it and send again.
    const fail = async (error: string, status: 400 | 409 = 400) => {
      await db.prepare(
        "INSERT INTO login_tickets (token_hash, user_id, email, phone, apple_sub, photo_url, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(await sha256(b.ticket!), t.user_id, t.email, t.phone, t.apple_sub, t.photo_url, now(), later(TICKET_MINUTES)).run();
      return c.json({ error }, status);
    };
    if (!firstName || !lastName) return fail("invalid_name");
    if (!phone) return fail("invalid_phone");
    if (!email) return fail("invalid_email");
    if (b.privacyAccepted !== true) return fail("privacy_required");
    const referral = REFERRAL_SOURCES.includes(b.referralSource as string) ? b.referralSource! : null;
    // The phone or email she typed (not proven) can't belong to someone else's card.
    const other = await db.prepare(
      `SELECT phone = ? AS samePhone FROM users WHERE deleted_at IS NULL AND google_sub IS NULL AND id <> ? AND (phone = ? OR (email = ? AND phone IS NOT NULL)) LIMIT 1`,
    ).bind(phone, t.user_id ?? "", phone, email).first<{ samePhone: number }>();
    if (other) return fail(other.samePhone ? "phone_taken" : "email_taken", 409);
    const stamp = now();
    const row = t.user_id
      ? await db.prepare(
          `UPDATE users SET first_name = ?, last_name = ?, phone = ?, email = ?, privacy_accepted_at = COALESCE(privacy_accepted_at, ?),
             marketing_opt_in = ?, referral_source = COALESCE(referral_source, ?), apple_sub = COALESCE(apple_sub, ?),
             email_verified_at = CASE WHEN ? IS NOT NULL THEN COALESCE(email_verified_at, ?) ELSE email_verified_at END,
             phone_status = CASE WHEN ? IS NOT NULL THEN 'verified' ELSE phone_status END
           WHERE id = ? AND deleted_at IS NULL RETURNING ${USER_COLUMNS}`,
        ).bind(firstName, lastName, phone, email, stamp, b.marketingOptIn === true ? 1 : 0, referral, t.apple_sub, t.email, stamp, t.phone, t.user_id).first<UserRow>()
      : await db.prepare(
          `INSERT INTO users (id, public_id, phone, email, first_name, last_name, photo_url, marketing_opt_in, privacy_accepted_at,
                              referral_source, apple_sub, email_verified_at, phone_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING ${USER_COLUMNS}`,
        ).bind(crypto.randomUUID(), randomToken(16), phone, email, firstName, lastName, t.photo_url, b.marketingOptIn === true ? 1 : 0, stamp,
               referral, t.apple_sub, t.email ? stamp : null, t.phone ? "verified" : null, stamp).first<UserRow>();
    if (!row) return fail("phone_taken", 409);
    return session(c, row);
  });

  // ---------- Face ID (the app) ----------

  // After signing in, the app asks for a device token and keeps it in the
  // Keychain behind Face ID. One per device; a new one replaces the old.
  app.post("/auth/device/register", requireRole("customer"), async (c) => {
    const b = await c.req.json<{ deviceId?: string; name?: string }>();
    if (typeof b.deviceId !== "string" || !/^[\w-]{8,64}$/.test(b.deviceId)) return c.json({ error: "invalid_device" }, 400);
    const token = randomToken();
    await c.env.DB.prepare(
      `INSERT INTO device_tokens (token_hash, user_id, device_id, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, device_id) DO UPDATE SET token_hash = excluded.token_hash, name = excluded.name,
         created_at = excluded.created_at, expires_at = excluded.expires_at, last_used_at = NULL`,
    ).bind(await sha256(token), c.get("user").id, b.deviceId, typeof b.name === "string" ? b.name.slice(0, 60) : null, now(), later(DEVICE_DAYS * 24 * 60)).run();
    return c.json({ token, expiresInDays: DEVICE_DAYS });
  });

  // Face ID switched off in the app: that device's token stops working.
  app.post("/auth/device/forget", requireRole("customer"), async (c) => {
    const { deviceId } = await c.req.json<{ deviceId?: string }>();
    await c.env.DB.prepare("DELETE FROM device_tokens WHERE user_id = ? AND device_id = ?").bind(c.get("user").id, typeof deviceId === "string" ? deviceId : "").run();
    return c.json({ ok: true });
  });

  // Face ID passed on the phone: the token opens a new session.
  // Rate-limited per IP; supports opt-in token rotation (rotate: true) while staying compatible with installed native binaries.
  app.post("/auth/device", async (c) => {
    const db = c.env.DB;
    const ip = c.req.header("CF-Connecting-IP") ?? "local";
    const window = Math.floor(Date.now() / 900_000);
    const bucket = `device-ip:${window}:${await sha256(ip)}`;
    const count = await db.prepare(
      `INSERT INTO password_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`,
    ).bind(bucket, later(30)).first<{ attempts: number }>();
    if (!count || count.attempts > 30) return c.json({ error: "too_many_attempts" }, 429);

    const { token, rotate } = await c.req.json<{ token?: string; rotate?: boolean }>();
    if (typeof token !== "string" || !token) return c.json({ error: "device_expired" }, 401);
    const stamp = now();
    const tokenHash = await sha256(token);
    await db.prepare("DELETE FROM device_tokens WHERE expires_at < ?").bind(stamp).run();
    const hit = await db.prepare("UPDATE device_tokens SET last_used_at = ? WHERE token_hash = ? AND expires_at > ? RETURNING user_id, device_id")
      .bind(stamp, tokenHash, stamp).first<{ user_id: string; device_id: string }>();
    const user = hit ? await db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? AND deleted_at IS NULL`).bind(hit.user_id).first<UserRow>() : null;
    if (!user || !hit) return c.json({ error: "device_expired" }, 401);

    let nextToken: string | undefined;
    if (rotate === true) {
      nextToken = randomToken();
      await db.prepare(
        "UPDATE device_tokens SET token_hash = ?, expires_at = ?, last_used_at = ? WHERE user_id = ? AND device_id = ? AND token_hash = ?",
      ).bind(await sha256(nextToken), later(DEVICE_DAYS * 24 * 60), stamp, hit.user_id, hit.device_id, tokenHash).run();
    }
    const sessionUser = await toSessionUser(c.env, user);
    await startSession(c, user.id, SESSION_DAYS[sessionUser.role]);
    return c.json(nextToken ? { user: sessionUser, token: nextToken, expiresInDays: DEVICE_DAYS } : { user: sessionUser });
  });

  // ---------- active sessions (inspect & revoke) ----------

  app.get("/auth/sessions", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const currentHash = await currentSessionHash(c);
    const { results } = await c.env.DB.prepare(
      `SELECT token_hash, id, user_agent, created_at, last_used_at
       FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_used_at, created_at) DESC`,
    ).bind(user.id, now()).all<{ token_hash: string; id: string | null; user_agent: string | null; created_at: string; last_used_at: string | null }>();

    const sessions = [];
    for (const r of results) {
      let id = r.id;
      if (!id) {
        id = crypto.randomUUID();
        await c.env.DB.prepare("UPDATE sessions SET id = ? WHERE token_hash = ?").bind(id, r.token_hash).run();
      }
      sessions.push({
        id,
        device: r.user_agent || "Navegador",
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at ?? r.created_at,
        current: r.token_hash === currentHash,
      });
    }
    return c.json({ sessions });
  });

  app.delete("/auth/sessions/:id", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const res = await c.env.DB.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").bind(id, user.id).run();
    if (!res.meta.changes) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  app.post("/auth/sessions/revoke-others", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const currentHash = await currentSessionHash(c);
    if (!currentHash) return c.json({ error: "not_authenticated" }, 401);
    const res = await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").bind(user.id, currentHash).run();
    return c.json({ ok: true, revoked: res.meta.changes ?? 0 });
  });
}
