import type { Env } from "./env";

// Class reminders for the iOS app, through Apple Push Notification service.
// Token auth: one .p8 key (secret APNS_KEY) signs a short JWT that APNs accepts
// for up to an hour. Unlike Web Push, the text travels in the push itself.

type ApnsEnv = Pick<Env, "APNS_KEY" | "APNS_KEY_ID" | "APNS_TEAM_ID">;
export const apnsConfigured = (env: Partial<Env>) => Boolean(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID);
const topic = (env: Env) => env.APNS_TOPIC || "mx.com.sloustudio.app";

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// Apple asks to reuse the token (refresh at most every 20 minutes, never older than 60).
let cached: { id: string; jwt: string; at: number } | null = null;

export async function providerToken(env: ApnsEnv) {
  const id = `${env.APNS_TEAM_ID}/${env.APNS_KEY_ID}`;
  if (cached && cached.id === id && Date.now() - cached.at < 40 * 60_000) return cached.jwt;
  const der = Uint8Array.from(atob(env.APNS_KEY!.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ alg: "ES256", kid: env.APNS_KEY_ID })}.${enc({ iss: env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  cached = { id, jwt: `${unsigned}.${b64url(sig)}`, at: Date.now() };
  return cached.jwt;
}

export interface Alert { title: string; body: string; tab?: string }

// Sends the alert to each of her iPhones; tokens Apple says are dead are removed.
export async function apnsTo(env: Env, userId: string, alert: Alert) {
  const { results } = await env.DB.prepare("SELECT id, token, sandbox FROM apns_tokens WHERE user_id = ?").bind(userId).all<{ id: string; token: string; sandbox: number }>();
  if (!results.length || !apnsConfigured(env)) return { sent: 0, failed: 0 };
  const jwt = await providerToken(env);
  const payload = JSON.stringify({ aps: { alert: { title: alert.title, body: alert.body }, sound: "default" }, tab: alert.tab ?? "clases" });
  let sent = 0, failed = 0;
  for (const t of results) {
    const host = t.sandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";
    const res = await fetch(`https://${host}/3/device/${t.token}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`, "apns-topic": topic(env), "apns-push-type": "alert", "apns-priority": "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 3600), "content-type": "application/json",
      },
      body: payload,
    }).catch(() => null);
    if (res?.status === 200) { sent++; continue; }
    failed++;
    const reason = res ? (await res.json<{ reason?: string }>().catch(() => ({ reason: undefined }))).reason : undefined;
    if (res?.status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" || reason === "DeviceTokenNotForTopic") {
      await env.DB.prepare("DELETE FROM apns_tokens WHERE id = ?").bind(t.id).run();
    } else if (res) console.log("apns", res.status, reason);
  }
  return { sent, failed };
}
