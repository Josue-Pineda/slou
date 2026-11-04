export interface Env {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_LOGIN_REDIRECT?: string;
  // The iOS app's OAuth client ("iOS" type, bundle mx.com.sloustudio.app): staff sign in from the app.
  GOOGLE_IOS_CLIENT_ID?: string;
  ADMIN_EMAILS: string;
  STUDIO_NAME: string;
  DEV_LOGIN?: string;
  LOYALTY_ENABLED?: string;
  // Pause API requests and reminders while a database is being moved.
  MAINTENANCE_MODE?: string;
  // Web Push (class reminders): the VAPID private key as a JWK (secret), and who to contact.
  VAPID_PRIVATE_JWK?: string;
  VAPID_SUBJECT?: string;
  // SQLite modifier for the studio's local time, e.g. "-6 hours" (Mexico City, no DST).
  STUDIO_UTC_OFFSET?: string;
  // Optional anti-bot check on sign-up; both must be set for it to run.
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  // iOS sign-up check (App Attest): "<Team ID>.<bundle id>". Unset = the app cannot sign up
  // where Turnstile is on. APPATTEST_DEVELOPMENT=1 also accepts Xcode builds.
  APPATTEST_APP_ID?: string;
  APPATTEST_DEVELOPMENT?: string;
  // iOS class reminders (APNs token auth): the .p8 key as PEM (secret), its key id and the team id.
  APNS_KEY?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_TOPIC?: string;
  // Android: separate Google projects are supported; private JSONs are Worker secrets.
  FCM_PROJECT_ID?: string;
  FCM_SERVICE_ACCOUNT?: string;
  PLAY_INTEGRITY_PROJECT_NUMBER?: string;
  PLAY_INTEGRITY_CERT_SHA256?: string;
  PLAY_INTEGRITY_SERVICE_ACCOUNT?: string;
  ANDROID_APP_LINK_SHA256?: string;
  // WhatsApp Cloud API (option B). While these are unset, messages go out as
  // wa.me links that a person sends from the studio's own WhatsApp.
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_ID?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  // Sign-in codes through Cloudflare Email Sending; MAIL_FROM must use an onboarded domain.
  EMAIL?: SendEmail;
  MAIL_FROM?: string;
  // Phone codes: "whatsapp" (Cloud API above plus an approved authentication
  // template, WHATSAPP_OTP_TEMPLATE) or "sms" (Twilio Verify). Unset = off.
  PHONE_CODE_CHANNEL?: string;
  WHATSAPP_OTP_TEMPLATE?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_VERIFY_SID?: string;
  // Sign in with Apple: comma-separated audiences — the app's bundle id
  // (mx.com.sloustudio.app) and the web Services ID. APPLE_WEB_CLIENT_ID is
  // the Services ID the web button uses; its return URL is <site>/api/auth/apple/redirect.
  APPLE_CLIENT_IDS?: string;
  APPLE_WEB_CLIENT_ID?: string;
  // Live bookings from Fitune: the bearer token the studio's Chrome extension sends (secret).
  FITUNE_SYNC_TOKEN?: string;
  // Online package sales (Stripe Checkout). Both secrets on = "Comprar" pays here;
  // either missing = it keeps going to Fitune. STRIPE_API_BASE only for the local smoke test.
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_API_BASE?: string;
}

export type Role = "customer" | "teacher" | "staff" | "admin";

export interface SessionUser {
  id: string;
  publicId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  photoUrl: string | null;
  role: Role;
}

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };
