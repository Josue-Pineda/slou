import type { Env } from "./env";
import { googleAccessToken, serviceAccount } from "./google";

export const fcmConfigured = (env: Env) => !!env.FCM_PROJECT_ID && !!serviceAccount(env.FCM_SERVICE_ACCOUNT);
export interface Reminder { title: string; body: string; tab: string; bookingId?: string; kind?: "reminder" | "promotion" | "test" }
// Data-only messages let the app discard a reminder after sign-out or account switching.
export async function fcmTo(env: Env, userId: string, reminder: Reminder) {
  if (!fcmConfigured(env)) return { sent: 0, failed: 0, configured: false };
  const { results } = await env.DB.prepare("SELECT token FROM fcm_tokens WHERE user_id = ?").bind(userId).all<{ token: string }>();
  const kind = reminder.kind ?? (reminder.bookingId ? "reminder" : "test");
  const collapseKey = reminder.bookingId ? `${kind}-${reminder.bookingId}` : "slou-test";
  let sent = 0, failed = 0;
  for (const row of results) {
    try {
      const auth = await googleAccessToken(env.FCM_SERVICE_ACCOUNT!, "https://www.googleapis.com/auth/firebase.messaging");
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env.FCM_PROJECT_ID!)}/messages:send`, {
        method: "POST", headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: {
          token: row.token, data: { ...reminder, kind, userId },
          android: { priority: "high", ttl: "3600s", collapse_key: collapseKey },
        } }),
      });
      if (res.ok) sent++;
      else {
        failed++;
        const error = await res.json<{ error?: { details?: { errorCode?: string }[] } }>().catch(() => ({}));
        // INVALID_ARGUMENT can mean a bad payload: only delete explicitly unregistered tokens.
        if ("error" in error && error.error?.details?.some((d) => d.errorCode === "UNREGISTERED")) {
          await env.DB.prepare("DELETE FROM fcm_tokens WHERE token = ? AND user_id = ?").bind(row.token, userId).run();
        }
        console.log("FCM send rejected", res.status);
      }
    } catch { failed++; console.log("FCM send unavailable"); }
  }
  return { sent, failed, configured: true };
}
