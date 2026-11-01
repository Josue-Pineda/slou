import type { Env } from "./env";
import { googleAccessToken, serviceAccount } from "./google";

export const integrityConfigured = (env: Env) => !!env.PLAY_INTEGRITY_PROJECT_NUMBER && !!env.PLAY_INTEGRITY_CERT_SHA256 && !!serviceAccount(env.PLAY_INTEGRITY_SERVICE_ACCOUNT);
export interface IntegrityVerdict {
  requestDetails?: { requestPackageName?: string; requestHash?: string; timestampMillis?: string };
  appIntegrity?: { packageName?: string; appRecognitionVerdict?: string; certificateSha256Digest?: string[] };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
  accountDetails?: { appLicensingVerdict?: string };
}
export function validIntegrity(v: IntegrityVerdict, requestHash: string, cert: string, now = Date.now()) {
  const d = v.requestDetails, a = v.appIntegrity;
  const timestamp = Number(d?.timestampMillis);
  return d?.requestPackageName === "mx.com.sloustudio.app" && d.requestHash === requestHash
    && Number.isFinite(timestamp) && now - timestamp >= -30_000 && now - timestamp <= 120_000
    && a?.packageName === "mx.com.sloustudio.app" && a.appRecognitionVerdict === "PLAY_RECOGNIZED"
    && !!a.certificateSha256Digest?.includes(cert)
    && !!v.deviceIntegrity?.deviceRecognitionVerdict?.includes("MEETS_DEVICE_INTEGRITY")
    && v.accountDetails?.appLicensingVerdict === "LICENSED";
}
export async function playIntegrityOk(env: Env, proof: unknown) {
  const p = proof as { challengeId?: unknown; token?: unknown } | null;
  if (!integrityConfigured(env) || !p || typeof p.challengeId !== "string" || typeof p.token !== "string" || p.token.length > 50000) return false;
  // One-time deletion also prevents replay across iOS and Android challenges.
  const row = await env.DB.prepare("DELETE FROM attest_challenges WHERE id = ? AND created_at >= ? RETURNING challenge")
    .bind(p.challengeId, new Date(Date.now() - 600_000).toISOString()).first<{ challenge: string }>();
  if (!row) return false;
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(row.challenge)));
    const hash = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const auth = await googleAccessToken(env.PLAY_INTEGRITY_SERVICE_ACCOUNT!, "https://www.googleapis.com/auth/playintegrity");
    const res = await fetch("https://playintegrity.googleapis.com/v1/mx.com.sloustudio.app:decodeIntegrityToken", {
      method: "POST", headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ integrity_token: p.token }),
    });
    if (!res.ok) return false;
    const data = await res.json<{ tokenPayloadExternal?: IntegrityVerdict }>();
    return !!data.tokenPayloadExternal && validIntegrity(data.tokenPayloadExternal, hash, env.PLAY_INTEGRITY_CERT_SHA256!);
  } catch { return false; }
}
