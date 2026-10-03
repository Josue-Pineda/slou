export interface Env {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  ADMIN_EMAILS: string;
  STUDIO_NAME: string;
  DEV_LOGIN?: string;
  // SQLite modifier for the studio's local time, e.g. "-6 hours" (Mexico City, no DST).
  STUDIO_UTC_OFFSET?: string;
  // Optional anti-bot check on sign-up; both must be set for it to run.
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
}

export type Role = "customer" | "staff" | "admin";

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
