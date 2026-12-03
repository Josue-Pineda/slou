import type { Context, Hono } from "hono";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { AppEnv } from "./env";
import { describeDevice, requireRole, SESSION_DAYS, startSession } from "./auth";
import { now, sha256, toSessionUser, USER_COLUMNS, type UserRow } from "./db";

// WebAuthn Passkeys for web (Face ID, Touch ID, Windows Hello, password managers).
// Uses vetted @simplewebauthn/server verification; challenges are one-time and stored in D1.

const CHALLENGE_MINUTES = 5;
const later = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const utf8 = new TextEncoder();

function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(str: string): Uint8Array<ArrayBuffer> {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Convert colon-separated SHA-256 cert fingerprints into Android Credential Manager origins.
export function androidPasskeyOrigins(fingerprints?: string): string[] {
  if (!fingerprints) return [];
  const out: string[] = [];
  for (const raw of fingerprints.split(",")) {
    const clean = raw.trim();
    if (!/^(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(clean)) continue;
    const bytes = new Uint8Array(clean.split(":").map((h) => parseInt(h, 16)));
    out.push(`android:apk-key-hash:${toB64Url(bytes)}`);
  }
  return out;
}

function rpFor(c: Context<AppEnv>) {
  const url = new URL(c.req.url);
  const androidOrigins = androidPasskeyOrigins(c.env.ANDROID_APP_LINK_SHA256);
  return {
    rpID: url.hostname,
    origin: url.origin,
    origins: [url.origin, ...androidOrigins],
    rpName: c.env.STUDIO_NAME ? `${c.env.STUDIO_NAME} Studio` : "SLOU Studio",
  };
}

async function rateLimitIp(c: Context<AppEnv>, scope: string, limit: number): Promise<boolean> {
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  const window = Math.floor(Date.now() / 900_000);
  const bucket = `${scope}:${window}:${await sha256(ip)}`;
  const count = await c.env.DB.prepare(
    `INSERT INTO password_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
     ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`,
  ).bind(bucket, later(30)).first<{ attempts: number }>();
  return !!count && count.attempts <= limit;
}

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: string;
  counter: number;
  device_type: string;
  backed_up: number;
  transports: string | null;
  aaguid: string | null;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
}

export function registerPasskeyRoutes(app: Hono<AppEnv>) {
  app.get("/auth/passkeys", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const { results } = await c.env.DB.prepare(
      `SELECT id, name, device_type AS deviceType, backed_up AS backedUp, created_at AS createdAt, last_used_at AS lastUsedAt
       FROM passkey_credentials WHERE user_id = ? ORDER BY created_at DESC`,
    ).bind(user.id).all<{ id: string; name: string | null; deviceType: string; backedUp: number; createdAt: string; lastUsedAt: string | null }>();
    return c.json({
      rpId: rpFor(c).rpID,
      passkeys: results.map((r) => ({
        id: r.id,
        name: r.name || "Passkey",
        deviceType: r.deviceType,
        backedUp: r.backedUp === 1,
        createdAt: r.createdAt,
        lastUsedAt: r.lastUsedAt,
      })),
    });
  });

  app.post("/auth/passkeys/register/options", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ promotion?: boolean }>().catch(() => ({} as { promotion?: boolean }));
    const { rpID, rpName } = rpFor(c);
    const { results: existing } = await c.env.DB.prepare(
      "SELECT id, transports FROM passkey_credentials WHERE user_id = ?",
    ).bind(user.id).all<{ id: string; transports: string | null }>();

    const userVerification = "preferred" as const;
    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userID: utf8.encode(user.id),
      userName: user.email,
      userDisplayName: user.name || user.email,
      attestationType: "none",
      excludeCredentials: existing.map((cred) => ({
        id: cred.id,
        transports: cred.transports ? (JSON.parse(cred.transports) as AuthenticatorTransport[]) : undefined,
      })),
      authenticatorSelection: {
        residentKey: "required",
        requireResidentKey: true,
        userVerification,
        ...(body.promotion ? { authenticatorAttachment: "platform" as const } : {}),
      },
    });

    const challengeId = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM passkey_challenges WHERE expires_at < ?").bind(now()),
      c.env.DB.prepare(
        `INSERT INTO passkey_challenges (id, challenge, user_id, kind, rp_id, user_verification, expires_at, created_at)
         VALUES (?, ?, ?, 'register', ?, ?, ?, ?)`,
      ).bind(challengeId, options.challenge, user.id, rpID, userVerification, later(CHALLENGE_MINUTES), now()),
    ]);
    return c.json({ challengeId, options });
  });

  app.post("/auth/passkeys/register/verify", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ challengeId?: string; response?: RegistrationResponseJSON; name?: string }>();
    if (!body.challengeId || !body.response) return c.json({ error: "invalid_passkey" }, 400);

    const ch = await c.env.DB.prepare(
      "DELETE FROM passkey_challenges WHERE id = ? AND user_id = ? AND kind = 'register' AND expires_at > ? RETURNING challenge, rp_id, user_verification",
    ).bind(body.challengeId, user.id, now()).first<{ challenge: string; rp_id: string; user_verification: string }>();
    if (!ch) return c.json({ error: "challenge_expired" }, 410);

    const { origins } = rpFor(c);
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: ch.challenge,
        expectedOrigin: origins,
        expectedRPID: ch.rp_id,
        requireUserVerification: ch.user_verification === "required",
      });
    } catch {
      return c.json({ error: "passkey_verify_failed" }, 400);
    }
    if (!verification.verified || !verification.registrationInfo) {
      return c.json({ error: "passkey_verify_failed" }, 400);
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;
    const label = (typeof body.name === "string" ? body.name.trim().slice(0, 60) : "") || describeDevice(c.req.header("User-Agent"));
    const transports = JSON.stringify(credential.transports ?? body.response.response?.transports ?? []);

    await c.env.DB.prepare(
      `INSERT INTO passkey_credentials (id, user_id, public_key, counter, device_type, backed_up, transports, aaguid, name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET public_key = excluded.public_key, counter = excluded.counter, name = excluded.name`,
    ).bind(
      credential.id,
      user.id,
      toB64Url(credential.publicKey),
      credential.counter,
      credentialDeviceType,
      credentialBackedUp ? 1 : 0,
      transports,
      aaguid ?? null,
      label,
      now(),
    ).run();

    return c.json({ ok: true, id: credential.id, name: label });
  });

  app.delete("/auth/passkeys/:id", requireRole("customer"), async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const res = await c.env.DB.prepare("DELETE FROM passkey_credentials WHERE id = ? AND user_id = ?").bind(id, user.id).run();
    if (!res.meta.changes) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  // Discoverable passkey login (no username required beforehand).
  app.post("/auth/passkeys/login/options", async (c) => {
    if (!(await rateLimitIp(c, "pk-opt", 40))) return c.json({ error: "too_many_attempts" }, 429);
    const { rpID } = rpFor(c);
    const userVerification = "preferred" as const;
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: [],
      userVerification,
    });
    const challengeId = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM passkey_challenges WHERE expires_at < ?").bind(now()),
      c.env.DB.prepare(
        `INSERT INTO passkey_challenges (id, challenge, user_id, kind, rp_id, user_verification, expires_at, created_at)
         VALUES (?, ?, NULL, 'authenticate', ?, ?, ?, ?)`,
      ).bind(challengeId, options.challenge, rpID, userVerification, later(CHALLENGE_MINUTES), now()),
    ]);
    return c.json({ challengeId, options });
  });

  app.post("/auth/passkeys/login/verify", async (c) => {
    if (!(await rateLimitIp(c, "pk-ver", 30))) return c.json({ error: "too_many_attempts" }, 429);
    const body = await c.req.json<{ challengeId?: string; response?: AuthenticationResponseJSON }>();
    if (!body.challengeId || !body.response?.id) return c.json({ error: "invalid_passkey" }, 400);

    // Explicit 404 when credential ID is unknown so the browser can clean it via Signal API.
    const cred = await c.env.DB.prepare(
      "SELECT id, user_id, public_key, counter, transports FROM passkey_credentials WHERE id = ?",
    ).bind(body.response.id).first<PasskeyRow>();
    if (!cred) return c.json({ error: "passkey_not_found" }, 404);

    const ch = await c.env.DB.prepare(
      "DELETE FROM passkey_challenges WHERE id = ? AND kind = 'authenticate' AND expires_at > ? RETURNING challenge, rp_id, user_verification",
    ).bind(body.challengeId, now()).first<{ challenge: string; rp_id: string; user_verification: string }>();
    if (!ch) return c.json({ error: "challenge_expired" }, 410);

    const { origins } = rpFor(c);
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: ch.challenge,
        expectedOrigin: origins,
        expectedRPID: ch.rp_id,
        credential: {
          id: cred.id,
          publicKey: fromB64Url(cred.public_key),
          counter: cred.counter,
          transports: cred.transports ? (JSON.parse(cred.transports) as AuthenticatorTransport[]) : undefined,
        },
        requireUserVerification: ch.user_verification === "required",
      });
    } catch {
      return c.json({ error: "passkey_verify_failed" }, 401);
    }
    if (!verification.verified) return c.json({ error: "passkey_verify_failed" }, 401);

    const row = await c.env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? AND deleted_at IS NULL`).bind(cred.user_id).first<UserRow>();
    if (!row) return c.json({ error: "passkey_not_found" }, 404);

    await c.env.DB.prepare(
      "UPDATE passkey_credentials SET counter = ?, last_used_at = ? WHERE id = ?",
    ).bind(verification.authenticationInfo.newCounter, now(), cred.id).run();

    const user = await toSessionUser(c.env, row);
    await startSession(c, row.id, SESSION_DAYS[user.role]);
    return c.json({ user });
  });
}
