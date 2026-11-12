import type { Env, Role, SessionUser } from "./env";

export const now = () => new Date().toISOString();

export function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const adminEmails = (env: Env) =>
  env.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

export async function roleFor(env: Env, email: string): Promise<Role> {
  const normalized = email.toLowerCase();
  if (!normalized) return "customer";
  if (adminEmails(env).includes(normalized)) return "admin";
  const staff = await env.DB.prepare("SELECT 1 FROM staff_emails WHERE email = ?").bind(normalized).first();
  if (staff) return "staff";
  const teacher = await env.DB.prepare(
    "SELECT 1 FROM teacher_access a JOIN teachers t ON t.id = a.teacher_id WHERE a.email = ? AND t.active = 1",
  ).bind(normalized).first();
  return teacher ? "teacher" : "customer";
}

export async function balanceOf(env: Env, userId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(qty), 0) AS balance FROM stamp_events WHERE user_id = ?")
    .bind(userId)
    .first<{ balance: number }>();
  return row?.balance ?? 0;
}

export interface UserRow {
  id: string;
  public_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  photo_url: string | null;
  google_sub: string | null;
  email_verified_at: string | null;
}

export const USER_COLUMNS = "id, public_id, email, first_name, last_name, phone, photo_url, google_sub, email_verified_at";

export const fullName = (row: Pick<UserRow, "first_name" | "last_name">) =>
  [row.first_name, row.last_name].filter(Boolean).join(" ") || null;

export async function toSessionUser(env: Env, row: UserRow): Promise<SessionUser> {
  // Only an account that proved its email (Google, Apple, or a code sent to it)
  // can hold a staff or admin role; typing a staff email in the sign-up form
  // never makes anyone staff.
  const role = row.google_sub || row.email_verified_at ? await roleFor(env, row.email) : "customer";
  return {
    id: row.id,
    publicId: row.public_id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    name: fullName(row),
    photoUrl: row.photo_url,
    role,
  };
}

export async function upsertGoogleUser(
  env: Env,
  profile: { sub: string; email: string; firstName: string | null; lastName: string | null; picture: string | null },
): Promise<UserRow> {
  const row = await env.DB.prepare(
    `INSERT INTO users (id, public_id, google_sub, email, first_name, last_name, photo_url, created_at, email_verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?8, ?8)
     ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email, first_name = excluded.first_name,
       last_name = excluded.last_name, photo_url = excluded.photo_url, email_verified_at = COALESCE(users.email_verified_at, excluded.created_at)
     RETURNING ${USER_COLUMNS}`,
  )
    .bind(crypto.randomUUID(), randomToken(16), profile.sub, profile.email.toLowerCase(), profile.firstName, profile.lastName, profile.picture, now())
    .first<UserRow>();
  if (!row) throw new Error("user upsert returned no row");
  return row;
}

// A client registered (her phone) or came to class without registering: Fitune and
// the platforms bring visits and bookings of people SLOU has no phone for. Staff
// and admin Google accounts have neither, so they never show up as clients.
export const IS_CLIENT = (u = "users") =>
  `(${u}.phone IS NOT NULL OR EXISTS (SELECT 1 FROM client_visits cv WHERE cv.user_id = ${u}.id) OR EXISTS (SELECT 1 FROM bookings cb WHERE cb.user_id = ${u}.id))`;

export async function customerByPublicId(env: Env, publicId: string): Promise<UserRow | null> {
  return env.DB.prepare(
    `SELECT ${USER_COLUMNS} FROM users WHERE public_id = ? AND ${IS_CLIENT()} AND deleted_at IS NULL`,
  )
    .bind(publicId)
    .first<UserRow>();
}

export async function customerById(env: Env, id: string): Promise<UserRow | null> {
  return env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ? AND ${IS_CLIENT()} AND deleted_at IS NULL`)
    .bind(id)
    .first<UserRow>();
}
