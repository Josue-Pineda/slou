import { Hono, type Context } from "hono";
import type { AppEnv, Env } from "./env";
import { getCookie } from "hono/cookie";
import { endSession, requireRole, sameOrigin, SESSION_DAYS, startSession, verifyGoogleCredential } from "./auth";
import { balanceOf, now, randomToken, roleFor, sha256, toSessionUser, upsertGoogleUser, USER_COLUMNS, customerById, customerByPublicId, type UserRow } from "./db";
import { cleanName, normalizeEmail, normalizePhone } from "./validate";
import { memberView } from "./members";
import { registerProductRoutes } from "./products";
import { customerHistory, registerSaleRoutes } from "./sales";
import { registerDashboardRoutes } from "./dashboard";
import { registerReportRoutes } from "./reports";
import { registerCustomerRoutes } from "./customers";
import { registerBookingRoutes } from "./bookings";
import { registerPushRoutes, sendReminders } from "./push";
import { fromB64, verifyAttestation } from "./appattest";
import { registerFinanceRoutes } from "./finance";
import { registerInvoiceRoutes } from "./invoices";
import { registerSiteRoutes } from "./site";
import { registerHomeRoutes } from "./home";
import { registerCommunityRoutes } from "./community";
import { registerMyStatsRoutes } from "./mystats";
import { registerMessageRoutes } from "./messages";
import { registerInsightRoutes } from "./insights";
import { cardState, isEventId, MAX_ADJUST, STAMPS_PER_REWARD } from "./rules";

const app = new Hono<AppEnv>().basePath("/api");

app.use("*", sameOrigin);

const isLocalhost = (url: string) => ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
const devLoginEnabled = (c: { env: AppEnv["Bindings"]; req: { url: string } }) =>
  c.env.DEV_LOGIN === "true" && isLocalhost(c.req.url);

export const REFERRAL_SOURCES = ["instagram", "recomendacion", "clase", "pasaba", "otro"];

// Accepts "MM-DD" (no year: we only need the month for a birthday treat).
function normalizeBirthday(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{2}-\d{2}$/.test(v)) return null;
  const [m, d] = v.split("-").map(Number);
  const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return maxDay && d >= 1 && d <= maxDay ? v : null;
}

async function turnstileOk(secret: string, token: unknown, ip?: string) {
  if (typeof token !== "string" || !token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const data = await res.json<{ success?: boolean }>().catch(() => ({ success: false }));
  return data.success === true;
}

// The iOS app proves itself with App Attest instead of solving Turnstile: it
// signs a one-time challenge (10 minutes, used once) with a key Apple vouches for.
const CHALLENGE_MINUTES = 10;
const challengeCutoff = () => new Date(Date.now() - CHALLENGE_MINUTES * 60_000).toISOString();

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

// ---------- public ----------

app.post("/attest/challenge", async (c) => {
  if (!c.env.APPATTEST_APP_ID) return c.json({ error: "app_attest_off" }, 404);
  const id = crypto.randomUUID(), challenge = randomToken();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM attest_challenges WHERE created_at < ?").bind(challengeCutoff()),
    c.env.DB.prepare("INSERT INTO attest_challenges (id, challenge, created_at) VALUES (?, ?, ?)").bind(id, challenge, now()),
  ]);
  return c.json({ id, challenge });
});

app.get("/config", (c) =>
  c.json({
    studioName: c.env.STUDIO_NAME,
    googleClientId: c.env.GOOGLE_CLIENT_ID || null,
    // Installed app (home screen): sign in by redirect. Needs the redirect URI in the Google OAuth client.
    googleRedirect: c.env.GOOGLE_LOGIN_REDIRECT === "1",
    devLogin: devLoginEnabled(c),
    googleIosClientId: c.env.GOOGLE_IOS_CLIENT_ID || null,
    stampsPerReward: STAMPS_PER_REWARD,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET ? c.env.TURNSTILE_SITE_KEY : null,
    // How the iOS app signs up: no check, App Attest, or not at all (Turnstile on, App Attest not set up).
    appSignup: c.env.APPATTEST_APP_ID ? "attest" : c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET ? "closed" : "open",
  }),
);

// Google is the door for staff and admins only. Customers register with the form.
async function staffLogin(c: Context<AppEnv>, profile: Parameters<typeof upsertGoogleUser>[1]) {
  if ((await roleFor(c.env, profile.email)) === "customer") return c.json({ error: "not_staff" }, 403);
  const row = await upsertGoogleUser(c.env, profile);
  await startSession(c, row.id, SESSION_DAYS.staff);
  return c.json({ user: await toSessionUser(c.env, row) });
}

app.post("/auth/google", async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) return c.json({ error: "google_not_configured" }, 503);
  const { credential } = await c.req.json<{ credential?: string }>();
  if (!credential) return c.json({ error: "missing_credential" }, 400);
  let profile;
  try {
    profile = await verifyGoogleCredential(credential, [c.env.GOOGLE_CLIENT_ID, c.env.GOOGLE_IOS_CLIENT_ID].filter((v): v is string => Boolean(v)));
  } catch {
    return c.json({ error: "invalid_credential" }, 401);
  }
  return staffLogin(c, profile);
});

// The same sign-in for the app installed on the iPad: popups don't come back to
// a home-screen app on iOS, so Google posts the credential here as a form and
// the browser lands on "/", which opens Negocio or Mostrador by role.
app.post("/auth/google/redirect", async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) return c.redirect("/staff", 303);
  const form = await c.req.parseBody();
  const csrf = typeof form.g_csrf_token === "string" ? form.g_csrf_token : "";
  if (!csrf || csrf !== getCookie(c, "g_csrf_token") || typeof form.credential !== "string") return c.redirect("/staff", 303);
  let profile;
  try {
    profile = await verifyGoogleCredential(form.credential, [c.env.GOOGLE_CLIENT_ID]);
  } catch {
    return c.redirect("/staff", 303);
  }
  if ((await roleFor(c.env, profile.email)) === "customer") return c.redirect("/staff", 303);
  const row = await upsertGoogleUser(c.env, profile);
  await startSession(c, row.id, SESSION_DAYS.staff);
  return c.redirect("/", 303);
});

// Local-only stand-in for the Google button, with the same staff-only rule.
app.post("/auth/dev", async (c) => {
  if (!devLoginEnabled(c)) return c.json({ error: "not_found" }, 404);
  const { email } = await c.req.json<{ email?: string }>();
  const normalized = normalizeEmail(email);
  if (!normalized) return c.json({ error: "invalid_email" }, 400);
  return staffLogin(c, { sub: `dev:${normalized}`, email: normalized, firstName: normalized.split("@")[0], lastName: null, picture: null });
});

// Customer sign-up, like the studio's current wallet form. No verification:
// the only thing a card can do is collect stamps at the counter, in person.
app.post("/register", async (c) => {
  const body = await c.req.json<{
    firstName?: string; lastName?: string; phone?: string; email?: string; privacyAccepted?: boolean; marketingOptIn?: boolean;
    birthday?: string | null; favoriteProductId?: string | null; referralSource?: string | null; turnstileToken?: string;
    appAttest?: { challengeId?: string; keyId?: string; attestation?: string };
  }>();
  const human = c.env.APPATTEST_APP_ID && body.appAttest
    ? await appAttestOk(c.env, body.appAttest)
    : !(c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET) || (await turnstileOk(c.env.TURNSTILE_SECRET, body.turnstileToken, c.req.header("CF-Connecting-IP")));
  if (!human) return c.json({ error: "bot_check_failed" }, 400);
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const phone = normalizePhone(body.phone);
  const email = normalizeEmail(body.email);
  if (!firstName || !lastName) return c.json({ error: "invalid_name" }, 400);
  if (!phone) return c.json({ error: "invalid_phone" }, 400);
  if (!email) return c.json({ error: "invalid_email" }, 400);
  if (body.privacyAccepted !== true) return c.json({ error: "privacy_required" }, 400);
  const birthday = body.birthday ? normalizeBirthday(body.birthday) : null;
  if (body.birthday && !birthday) return c.json({ error: "invalid_birthday" }, 400);
  const referral = REFERRAL_SOURCES.includes(body.referralSource as string) ? body.referralSource! : null;
  const favorite = body.favoriteProductId
    ? (await c.env.DB.prepare("SELECT id FROM products WHERE id = ? AND category = 'smoothie' AND active = 1").bind(body.favoriteProductId).first<{ id: string }>())?.id ?? null
    : null;

  // A phone or email that already has a card never logs into it from here;
  // otherwise anyone who knows a customer's number could take her card.
  const taken = await c.env.DB.prepare(
    `SELECT phone = ? AS samePhone FROM users
     WHERE phone IS NOT NULL AND deleted_at IS NULL AND (phone = ? OR email = ?) LIMIT 1`,
  )
    .bind(phone, phone, email)
    .first<{ samePhone: number }>();
  if (taken) {
    // A contact imported from Fitune (never registered here, no stamps yet) is
    // the same person when both phone and email match: she claims that row
    // instead of being told her number is taken.
    const claimed = await c.env.DB.prepare(
      `UPDATE users SET first_name = ?, last_name = ?, marketing_opt_in = ?, privacy_accepted_at = ?, birthday = ?,
              favorite_product_id = ?, referral_source = ?
       WHERE phone = ? AND email = ? AND deleted_at IS NULL AND external_source IS NOT NULL AND privacy_accepted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM stamp_events e WHERE e.user_id = users.id)
       RETURNING ${USER_COLUMNS}`,
    )
      .bind(firstName, lastName, body.marketingOptIn === true ? 1 : 0, now(), birthday, favorite, referral, phone, email)
      .first<UserRow>();
    if (!claimed) return c.json({ error: taken.samePhone ? "phone_taken" : "email_taken" }, 409);
    await startSession(c, claimed.id, SESSION_DAYS.customer);
    return c.json({ user: await toSessionUser(c.env, claimed) });
  }
  // Someone imported without a phone gets it now, on the same row (keeps her history).
  const adopted = await c.env.DB.prepare(
    `UPDATE users SET phone = ?, first_name = ?, last_name = ?, marketing_opt_in = ?, privacy_accepted_at = ?, birthday = ?,
            favorite_product_id = ?, referral_source = ?
     WHERE id = (SELECT id FROM users WHERE email = ? AND phone IS NULL AND google_sub IS NULL AND deleted_at IS NULL
                   AND external_source IS NOT NULL LIMIT 1)
     RETURNING ${USER_COLUMNS}`,
  )
    .bind(phone, firstName, lastName, body.marketingOptIn === true ? 1 : 0, now(), birthday, favorite, referral, email)
    .first<UserRow>();
  if (adopted) {
    await startSession(c, adopted.id, SESSION_DAYS.customer);
    return c.json({ user: await toSessionUser(c.env, adopted) });
  }
  // DO NOTHING without a target covers both unique indexes if two sign-ups race.
  const row = await c.env.DB.prepare(
    `INSERT INTO users (id, public_id, phone, email, first_name, last_name, marketing_opt_in, privacy_accepted_at,
                        birthday, favorite_product_id, referral_source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO NOTHING
     RETURNING ${USER_COLUMNS}`,
  )
    .bind(crypto.randomUUID(), randomToken(16), phone, email, firstName, lastName, body.marketingOptIn === true ? 1 : 0, now(),
          birthday, favorite, referral, now())
    .first<UserRow>();
  if (!row) return c.json({ error: "phone_taken" }, 409);
  await startSession(c, row.id, SESSION_DAYS.customer);
  return c.json({ user: await toSessionUser(c.env, row) });
});

// Reopens a card on a new phone with the one-time code reception showed.
app.post("/recover", async (c) => {
  const { token } = await c.req.json<{ token?: string }>();
  if (!token) return c.json({ error: "invalid_token" }, 400);
  const hash = await sha256(token);
  const claimed = await c.env.DB.prepare(
    `UPDATE recovery_tokens SET used_at = ?
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
     RETURNING user_id`,
  )
    .bind(now(), hash, now())
    .first<{ user_id: string }>();
  if (!claimed) return c.json({ error: "invalid_token" }, 410);
  const member = await customerById(c.env, claimed.user_id);
  if (!member) return c.json({ error: "invalid_token" }, 410);
  // The old phone is presumed lost: its session stops working.
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(member.id).run();
  await startSession(c, member.id, SESSION_DAYS.customer);
  return c.json({ user: await toSessionUser(c.env, member) });
});

app.post("/auth/logout", async (c) => {
  await endSession(c);
  return c.json({ ok: true });
});

// ---------- customer ----------

app.get("/me", requireRole("customer"), async (c) => {
  const user = c.get("user");
  const history = user.role === "customer" ? await customerHistory(c.env, user.id) : null;
  return c.json({ user, card: cardState(await balanceOf(c.env, user.id)), history });
});

// Staff edit how their own name shows in the app (the profile menu).
app.patch("/staff/me", requireRole("staff"), async (c) => {
  const b = await c.req.json<{ firstName?: unknown; lastName?: unknown }>();
  const firstName = cleanName(b.firstName), lastName = b.lastName ? cleanName(b.lastName) : null;
  if (!firstName || (b.lastName && !lastName)) return c.json({ error: "invalid_name" }, 400);
  await c.env.DB.prepare("UPDATE users SET first_name = ?, last_name = ? WHERE id = ?").bind(firstName, lastName, c.get("user").id).run();
  return c.json({ ok: true });
});

app.delete("/me", requireRole("customer"), async (c) => {
  const user = c.get("user");
  // Personal data goes; anonymous ledger rows stay so the studio's history still adds up.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users SET email = '', first_name = NULL, last_name = NULL, phone = NULL, photo_url = NULL,
         google_sub = NULL, marketing_opt_in = 0, birthday = NULL, favorite_product_id = NULL, referral_source = NULL, public_id = ?, deleted_at = ? WHERE id = ?`,
    ).bind(randomToken(16), now(), user.id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
  ]);
  await endSession(c);
  return c.json({ ok: true });
});

// ---------- staff ----------

app.get("/staff/member/:publicId", requireRole("staff"), async (c) => {
  const member = await customerByPublicId(c.env, c.req.param("publicId"));
  if (!member) return c.json({ error: "member_not_found" }, 404);
  return c.json({ member: await memberView(c.env, member) });
});

app.get("/staff/search", requireRole("staff"), async (c) => {
  const q = (c.req.query("q") ?? "").trim().toLowerCase().replace(/[%_]/g, "");
  if (q.length < 2) return c.json({ members: [] });
  const like = `%${q}%`;
  const digits = q.replace(/\D/g, "");
  const { results } = await c.env.DB.prepare(
    `SELECT ${USER_COLUMNS} FROM users
     WHERE phone IS NOT NULL AND deleted_at IS NULL AND (
       LOWER(first_name || ' ' || COALESCE(last_name, '')) LIKE ? OR email LIKE ?
       OR (? <> '' AND phone LIKE ?)
     )
     ORDER BY first_name, last_name LIMIT 10`,
  )
    .bind(like, like, digits.length >= 4 ? digits : "", `%${digits}%`)
    .all<UserRow>();
  return c.json({ members: await Promise.all(results.map((m) => memberView(c.env, m))) });
});

const RECOVERY_MINUTES = 10;

app.post("/staff/recovery", requireRole("staff"), async (c) => {
  const { publicId } = await c.req.json<{ publicId?: string }>();
  const member = publicId ? await customerByPublicId(c.env, publicId) : null;
  if (!member) return c.json({ error: "member_not_found" }, 404);
  const token = randomToken();
  const expires = new Date(Date.now() + RECOVERY_MINUTES * 60_000).toISOString();
  await c.env.DB.prepare("INSERT INTO recovery_tokens (token_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), member.id, c.get("user").id, expires)
    .run();
  // The token travels in the URL fragment, which browsers never send to the server or its logs.
  return c.json({ url: `${new URL(c.req.url).origin}/recuperar#${token}`, expiresAt: expires });
});

// ---------- admin ----------

app.get("/admin/members/:id/events", requireRole("admin"), async (c) => {
  const member = await customerById(c.env, c.req.param("id"));
  if (!member) return c.json({ error: "member_not_found" }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT e.id, e.qty, e.kind, e.note, e.created_at AS createdAt,
            COALESCE(s.first_name, s.email) AS staffName
     FROM stamp_events e JOIN users s ON s.id = e.staff_id
     WHERE e.user_id = ? ORDER BY e.created_at DESC LIMIT 200`,
  )
    .bind(member.id)
    .all();
  return c.json({ member: await memberView(c.env, member), events: results });
});

app.post("/admin/adjust", requireRole("admin"), async (c) => {
  const admin = c.get("user");
  const { eventId, userId, qty, note } = await c.req.json<{ eventId?: string; userId?: string; qty?: number; note?: string }>();
  if (!isEventId(eventId)) return c.json({ error: "invalid_event_id" }, 400);
  if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty!) > MAX_ADJUST) return c.json({ error: "invalid_qty" }, 400);
  if (!note?.trim()) return c.json({ error: "note_required" }, 400);
  const member = userId ? await customerById(c.env, userId) : null;
  if (!member) return c.json({ error: "member_not_found" }, 404);

  // An adjustment may never leave a negative balance.
  const result = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO stamp_events (id, user_id, qty, kind, staff_id, note, created_at)
     SELECT ?, ?, ?, 'adjust', ?, ?, ?
     WHERE (SELECT COALESCE(SUM(qty), 0) FROM stamp_events WHERE user_id = ?) + ? >= 0`,
  )
    .bind(eventId, member.id, qty, admin.id, note.trim(), now(), member.id, qty)
    .run();
  if (result.meta.changes === 0) {
    const existing = await c.env.DB.prepare("SELECT 1 FROM stamp_events WHERE id = ?").bind(eventId).first();
    if (!existing) return c.json({ error: "negative_balance" }, 409);
  }
  return c.json({ member: await memberView(c.env, member) });
});

app.get("/admin/staff", requireRole("admin"), async (c) => {
  const { results } = await c.env.DB.prepare("SELECT email, created_at AS createdAt FROM staff_emails ORDER BY email").all();
  return c.json({ staff: results });
});

app.post("/admin/staff", requireRole("admin"), async (c) => {
  const { email } = await c.req.json<{ email?: string }>();
  const normalized = email?.trim().toLowerCase();
  if (!normalized || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) return c.json({ error: "invalid_email" }, 400);
  await c.env.DB.prepare("INSERT OR IGNORE INTO staff_emails (email, added_by, created_at) VALUES (?, ?, ?)")
    .bind(normalized, c.get("user").id, now())
    .run();
  return c.json({ ok: true });
});

app.delete("/admin/staff/:email", requireRole("admin"), async (c) => {
  await c.env.DB.prepare("DELETE FROM staff_emails WHERE email = ?").bind(c.req.param("email").toLowerCase()).run();
  return c.json({ ok: true });
});

registerProductRoutes(app);
registerSaleRoutes(app);
registerDashboardRoutes(app);
registerReportRoutes(app);
registerCustomerRoutes(app);
registerBookingRoutes(app);
registerPushRoutes(app);
registerFinanceRoutes(app);
registerInvoiceRoutes(app);
registerSiteRoutes(app);
registerHomeRoutes(app);
registerCommunityRoutes(app);
registerMyStatsRoutes(app);
registerMessageRoutes(app);
registerInsightRoutes(app);

app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});

export default {
  fetch: app.fetch,
  // Every 15 minutes: class reminders (Cron Triggers work on the free plan).
  async scheduled(_: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    ctx.waitUntil(sendReminders(env));
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
