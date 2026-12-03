import { registerCommerceRoutes } from "./commerce";
import { registerPackageRuleRoutes } from "./package-rules";
import { registerClassCatalogRoutes } from "./class-catalogs";
import { integrityConfigured } from "./playintegrity";
import type { Env } from "./env";
import { Hono, type Context } from "hono";
import type { AppEnv } from "./env";
import { getCookie } from "hono/cookie";
import { devLoginEnabled, endSession, requireRole, sameOrigin, SESSION_DAYS, startSession, verifyGoogleCredential } from "./auth";
import { balanceOf, now, randomToken, roleFor, toSessionUser, upsertGoogleUser, USER_COLUMNS, customerById, customerByPublicId, IS_CLIENT, type UserRow } from "./db";
import { cleanName, normalizeEmail, normalizePhone, REFERRAL_SOURCES } from "./validate";
import { memberView } from "./members";
import { registerProductRoutes } from "./products";
import { customerHistory, registerSaleRoutes } from "./sales";
import { registerDashboardRoutes } from "./dashboard";
import { registerClassAnalysisRoutes } from "./class-analysis";
import { registerReportRoutes } from "./reports";
import { registerCustomerRoutes } from "./customers";
import { registerTeacherRoutes } from "./teachers";
import { registerKioskRoutes } from "./kiosk";
import { registerBookingRoutes } from "./bookings";
import { registerPushRoutes, sendReminders } from "./push";
import { challengeCutoff, isHuman } from "./human";
import { loginOptions, registerLoginRoutes } from "./login";
import { registerPasskeyRoutes } from "./passkeys";
import { registerFinanceRoutes } from "./finance";
import { registerInvoiceRoutes } from "./invoices";
import { registerCardFeeRoutes } from "./card-fees";
import { registerCashFlowRoutes } from "./cashflow";
import { registerPlatformCheckinRoutes } from "./platform-checkins";
import { registerFituneSalesRoutes } from "./fitune-sales";
import { registerFituneCalendarRoutes } from "./fitune-calendar";
import { registerSiteRoutes } from "./site";
import { robotsResponse, siteHtmlResponse, sitemapResponse } from "./site-seo";
import { registerHomeRoutes } from "./home";
import { registerCommunityRoutes } from "./community";
import { customProfilePhoto, registerClientProfileRoutes } from "./client-profile";
import { registerMyStatsRoutes } from "./mystats";
import { registerMessageRoutes } from "./messages";
import { registerInsightRoutes } from "./insights";
import { registerStripeRoutes, stripeOn } from "./stripe";
import { cardState, isEventId, loyaltyEnabled, MAX_ADJUST, STAMPS_PER_REWARD, STUDIO_BEDS } from "./rules";

const app = new Hono<AppEnv>().basePath("/api");

app.use("*", sameOrigin);



// Accepts "MM-DD" (no year: we only need the month for a birthday treat).
function normalizeBirthday(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{2}-\d{2}$/.test(v)) return null;
  const [m, d] = v.split("-").map(Number);
  const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return maxDay && d >= 1 && d <= maxDay ? v : null;
}

// ---------- public ----------

app.post("/attest/challenge", async (c) => {
  if (!c.env.APPATTEST_APP_ID && !integrityConfigured(c.env)) return c.json({ error: "app_attest_off" }, 404);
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
    loyaltyEnabled: loyaltyEnabled(c.env),
    stampsPerReward: STAMPS_PER_REWARD,
    beds: STUDIO_BEDS,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET ? c.env.TURNSTILE_SITE_KEY : null,
    // How the iOS app signs up: no check, App Attest, or not at all (Turnstile on, App Attest not set up).
    appSignup: c.env.APPATTEST_APP_ID ? "attest" : c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET ? "closed" : "open",
    androidSignup: integrityConfigured(c.env) ? "integrity" : c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET ? "closed" : "open",
    integrityProjectNumber: integrityConfigured(c.env) ? c.env.PLAY_INTEGRITY_PROJECT_NUMBER : null,
    // The doors "Entrar" shows: email code, phone code (WhatsApp), Google, Apple.
    login: loginOptions(c),
    // Packages paid here with Stripe Checkout; off = "Comprar" goes to Fitune.
    onlineSales: stripeOn(c.env),
  }),
);

// The iPad redirect sign-in and the local dev login stay staff-only.
async function staffLogin(c: Context<AppEnv>, profile: Parameters<typeof upsertGoogleUser>[1]) {
  if ((await roleFor(c.env, profile.email)) === "customer") return c.json({ error: "not_staff" }, 403);
  const row = await upsertGoogleUser(c.env, profile);
  await startSession(c, row.id, SESSION_DAYS[await roleFor(c.env, row.email)]);
  return c.json({ user: await toSessionUser(c.env, row) });
}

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
  await startSession(c, row.id, SESSION_DAYS[await roleFor(c.env, row.email)]);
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
    playIntegrity?: unknown;
  }>();
  if (!(await isHuman(c, body))) return c.json({ error: "bot_check_failed" }, 400);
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

  // Never claim or adopt an existing customer row (including Fitune imports without
  // phone) from the unverified form: existing accounts must prove ownership via email
  // code or Google sign-in (/auth/code/* or /auth/google).
  const taken = await c.env.DB.prepare(
    `SELECT phone = ? AS samePhone FROM users
     WHERE deleted_at IS NULL AND google_sub IS NULL AND (phone = ? OR email = ?) LIMIT 1`,
  )
    .bind(phone, phone, email)
    .first<{ samePhone: number }>();
  if (taken) {
    return c.json({ error: taken.samePhone ? "phone_taken" : "email_taken" }, 409);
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

app.post("/auth/logout", async (c) => {
  const b = await c.req.json<{ deviceId?: unknown }>().catch(() => ({}) as { deviceId?: unknown });
  await endSession(c, typeof b.deviceId === "string" ? b.deviceId : undefined);
  return c.json({ ok: true });
});

// ---------- customer ----------

app.get("/me", requireRole("customer"), async (c) => {
  const user = c.get("user");
  const history = user.role === "customer" ? await customerHistory(c.env, user.id) : null;
  const photoUrl = await customProfilePhoto(c.env, user.id, c.req.url);
  return c.json({ user: photoUrl ? { ...user, photoUrl } : user, customPhoto: !!photoUrl, card: cardState(await balanceOf(c.env, user.id)), history });
});

// Staff edit how their own name shows in the app (the profile menu).
app.patch("/staff/me", requireRole("staff"), async (c) => {
  const b = await c.req.json<{ firstName?: unknown; lastName?: unknown }>();
  const firstName = cleanName(b.firstName), lastName = b.lastName ? cleanName(b.lastName) : null;
  if (!firstName || (b.lastName && !lastName)) return c.json({ error: "invalid_name" }, 400);
  await c.env.DB.prepare("UPDATE users SET first_name = ?, last_name = ? WHERE id = ?").bind(firstName, lastName, c.get("user").id).run();
  return c.json({ ok: true });
});

// The side menu order each staff member chose (drag and drop). Unknown or
// repeated names are refused; sections added later simply go at the end.
const NAV_SECTIONS = ["Inicio", "Ventas", "Clases", "Clientas", "Nómina", "Tienda", "Finanzas", "Reportes", "Configuración"];

app.get("/staff/me/nav-order", requireRole("staff"), async (c) => {
  const row = await c.env.DB.prepare("SELECT nav_order FROM users WHERE id = ?").bind(c.get("user").id).first<{ nav_order: string | null }>();
  let order: string[] = [];
  try { order = row?.nav_order ? (JSON.parse(row.nav_order) as string[]) : []; } catch { order = []; }
  return c.json({ order: order.filter((n) => NAV_SECTIONS.includes(n)) });
});

app.put("/staff/me/nav-order", requireRole("staff"), async (c) => {
  const b = await c.req.json<{ order?: unknown }>().catch(() => ({}) as { order?: unknown });
  const order = b.order;
  if (!Array.isArray(order) || order.length > NAV_SECTIONS.length || order.some((n) => typeof n !== "string" || !NAV_SECTIONS.includes(n))
    || new Set(order).size !== order.length) return c.json({ error: "invalid_nav_order" }, 400);
  await c.env.DB.prepare("UPDATE users SET nav_order = ? WHERE id = ?").bind(order.length ? JSON.stringify(order) : null, c.get("user").id).run();
  return c.json({ order });
});

app.delete("/me", requireRole("customer"), async (c) => {
  const user = c.get("user");
  // Personal data goes; anonymous ledger rows stay so the studio's history still adds up.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users SET email = '', first_name = NULL, last_name = NULL, phone = NULL, photo_url = NULL,
         google_sub = NULL, apple_sub = NULL, email_verified_at = NULL, marketing_opt_in = 0, birthday = NULL, favorite_product_id = NULL, referral_source = NULL, weekly_goal = NULL, notify_nudges = 0, public_id = ?, deleted_at = ? WHERE id = ?`,
    ).bind(randomToken(16), now(), user.id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    c.env.DB.prepare("DELETE FROM device_tokens WHERE user_id = ?").bind(user.id),
    c.env.DB.prepare("DELETE FROM password_credentials WHERE email = ?").bind(user.email),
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
     WHERE ${IS_CLIENT()} AND deleted_at IS NULL AND (
       LOWER(first_name || ' ' || COALESCE(last_name, '')) LIKE ? OR email LIKE ?
       OR (? <> '' AND phone LIKE ?)
     )
     ORDER BY first_name, last_name LIMIT 10`,
  )
    .bind(like, like, digits.length >= 4 ? digits : "", `%${digits}%`)
    .all<UserRow>();
  return c.json({ members: await Promise.all(results.map((m) => memberView(c.env, m))) });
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
  if (!loyaltyEnabled(c.env)) return c.json({ error: "loyalty_paused" }, 409);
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

registerClassCatalogRoutes(app);
registerPackageRuleRoutes(app);
registerCommerceRoutes(app);
registerLoginRoutes(app);
registerPasskeyRoutes(app);
registerProductRoutes(app);
registerSaleRoutes(app);
registerDashboardRoutes(app);
registerClassAnalysisRoutes(app);
registerReportRoutes(app);
registerCustomerRoutes(app);
registerBookingRoutes(app);
registerKioskRoutes(app);
registerTeacherRoutes(app);
registerPushRoutes(app);
// Before Finanzas: its /admin/finance/:table/:id/void would take the card statement's.
registerCardFeeRoutes(app);
registerCashFlowRoutes(app);
registerFinanceRoutes(app);
registerInvoiceRoutes(app);
registerPlatformCheckinRoutes(app);
registerFituneSalesRoutes(app);
registerFituneCalendarRoutes(app);
registerSiteRoutes(app);
registerHomeRoutes(app);
registerCommunityRoutes(app);
registerMyStatsRoutes(app);
registerClientProfileRoutes(app);
registerMessageRoutes(app);
registerInsightRoutes(app);
registerStripeRoutes(app);

app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  if (!headers.has("X-Content-Type-Options")) headers.set("X-Content-Type-Options", "nosniff");
  if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (!headers.has("X-Frame-Options")) headers.set("X-Frame-Options", "DENY");
  if (!headers.has("Permissions-Policy")) headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (env.MAINTENANCE_MODE === "1") return withSecurityHeaders(Response.json({ error: "maintenance", message: "Estamos realizando mantenimiento. Intenta de nuevo en unos minutos." }, {
      status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" },
    }));
    const url = new URL(request.url);
    if (url.pathname === "/robots.txt") return withSecurityHeaders(robotsResponse(url.origin));
    if (url.pathname === "/sitemap.xml") return withSecurityHeaders(sitemapResponse(url.origin));
    if (url.pathname === "/sitio" || url.pathname.startsWith("/sitio/")) {
      const html = await siteHtmlResponse(request, env);
      if (html) return withSecurityHeaders(html);
    }
    if (url.pathname === "/.well-known/assetlinks.json") {
      const certificates = (env.ANDROID_APP_LINK_SHA256 ?? "").split(",").map((s) => s.trim()).filter((s) => /^(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(s));
      if (!certificates.length) return withSecurityHeaders(new Response("[]", { status: 404, headers: { "Content-Type": "application/json" } }));
      return withSecurityHeaders(Response.json([{
        relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
        target: { namespace: "android_app", package_name: "mx.com.sloustudio.app", sha256_cert_fingerprints: certificates },
      }]));
    }
    return withSecurityHeaders(await app.fetch(request, env, ctx));
  },
  // Every 15 minutes: class reminders (Cron Triggers work on the free plan).
  async scheduled(_: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    if (env.MAINTENANCE_MODE === "1") return;
    ctx.waitUntil(sendReminders(env));
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
