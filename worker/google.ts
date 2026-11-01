import { SignJWT, importPKCS8 } from "jose";

interface ServiceAccount { client_email: string; private_key: string; project_id: string }
export function serviceAccount(raw?: string): ServiceAccount | null {
  try {
    const s = JSON.parse(raw ?? "{}");
    return typeof s.client_email === "string" && typeof s.private_key === "string" && typeof s.project_id === "string" ? s : null;
  } catch { return null; }
}
const tokens = new Map<string, { token: string; until: number }>();
// Separate scopes and keys: Firebase and Integrity may live in different projects.
export async function googleAccessToken(raw: string, scope: string) {
  const account = serviceAccount(raw);
  if (!account) throw new Error("google_service_account_missing");
  const cacheKey = `${account.client_email}:${scope}:${account.private_key}`;
  const cached = tokens.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached.token;
  const key = await importPKCS8(account.private_key, "RS256");
  const jwt = await new SignJWT({ scope }).setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(account.client_email).setAudience("https://oauth2.googleapis.com/token").setIssuedAt().setExpirationTime("1h").sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const data = await res.json<{ access_token?: string; expires_in?: number }>();
  if (!res.ok || !data.access_token) throw new Error(`google_auth_${res.status}`);
  tokens.set(cacheKey, { token: data.access_token, until: Date.now() + (Math.min(data.expires_in ?? 3600, 3600) - 60) * 1000 });
  return data.access_token;
}
