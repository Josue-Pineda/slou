import { integrityConfigured, playIntegrityOk } from "./playintegrity";
import type { Context } from "hono";
import type { AppEnv, Env } from "./env";
import { fromB64, verifyAttestation } from "./appattest";

// Is a person (or the real app) on the other side? Sign-up and sending a sign-in
// code ask this: the web solves Turnstile, the iOS app proves itself with App
// Attest. With neither configured (local, or production today) everyone passes.

async function turnstileOk(secret: string, token: unknown, expectedHostname: string, ip?: string) {
  if (typeof token !== "string" || !token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const data = await res.json<{ success?: boolean; hostname?: string }>().catch(() => ({ success: false, hostname: undefined }));
  if (data.success !== true) return false;
  if (data.hostname && expectedHostname !== "localhost" && data.hostname !== expectedHostname) return false;
  return true;
}

// The iOS app proves itself with App Attest instead of solving Turnstile: it
// signs a one-time challenge (10 minutes, used once) with a key Apple vouches for.
const CHALLENGE_MINUTES = 10;
export const challengeCutoff = () => new Date(Date.now() - CHALLENGE_MINUTES * 60_000).toISOString();

async function appAttestOk(env: Env, proof: unknown) {
  const p = proof as { challengeId?: unknown; keyId?: unknown; attestation?: unknown } | null;
  if (!env.APPATTEST_APP_ID || !p || typeof p.challengeId !== "string" || typeof p.keyId !== "string" || typeof p.attestation !== "string") return false;
  const row = await env.DB.prepare("DELETE FROM attest_challenges WHERE id = ? AND created_at >= ? RETURNING challenge")
    .bind(p.challengeId, challengeCutoff()).first<{ challenge: string }>();
  if (!row) return false;
  try {
    const result = await verifyAttestation({
      appId: env.APPATTEST_APP_ID, keyId: p.keyId, attestation: fromB64(p.attestation),
      clientDataHash: new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(row.challenge))),
      allowDevelopment: env.APPATTEST_DEVELOPMENT === "1",
    });
    if (!result.ok) console.log("app attest rejected:", result.reason);
    return result.ok;
  } catch (e) {
    console.log("app attest error:", e);
    return false;
  }
}

export async function isHuman(c: Context<AppEnv>, body: { turnstileToken?: unknown; appAttest?: unknown; playIntegrity?: unknown }) {
  const { env } = c;
  if (body.playIntegrity) return integrityConfigured(env) && playIntegrityOk(env, body.playIntegrity);
  if (env.APPATTEST_APP_ID && body.appAttest) return appAttestOk(env, body.appAttest);
  return !(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET) || turnstileOk(env.TURNSTILE_SECRET, body.turnstileToken, new URL(c.req.url).hostname, c.req.header("CF-Connecting-IP"));
}
