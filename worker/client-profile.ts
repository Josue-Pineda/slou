import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { bodyLimit } from "hono/body-limit";
import { requireRole } from "./auth";
import { localToday } from "./util";

const PHOTO_PATH = "/me/profile-photo";
const MAX_PHOTO = 512 * 1024;

export async function customProfilePhoto(env: AppEnv["Bindings"], id: string, requestUrl: string) {
  const row = await env.DB.prepare("SELECT version FROM client_profile_photos WHERE user_id = ?").bind(id).first<{ version: string }>();
  return row ? new URL(`/api${PHOTO_PATH}?v=${row.version}`, requestUrl).toString() : null;
}

export function registerClientProfileRoutes(app: Hono<AppEnv>) {
  app.get(PHOTO_PATH, requireRole("customer"), async (c) => {
    const row = await c.env.DB.prepare("SELECT jpeg FROM client_profile_photos WHERE user_id = ? AND version = ?")
      .bind(c.get("user").id, c.req.query("v") ?? "").first<{ jpeg: ArrayBuffer | number[] }>();
    if (!row) return c.notFound();
    return c.body(row.jpeg instanceof ArrayBuffer ? row.jpeg : new Uint8Array(row.jpeg), 200, {
      "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    });
  });

  app.post(PHOTO_PATH, requireRole("customer"), bodyLimit({
    maxSize: MAX_PHOTO,
    onError: (c) => c.json({ error: "image_too_large" }, 413),
  }), async (c) => {
    const jpeg = new Uint8Array(await c.req.arrayBuffer());
    if (c.req.header("Content-Type") !== "image/jpeg" || jpeg.length < 5 ||
        jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff || jpeg.at(-2) !== 0xff || jpeg.at(-1) !== 0xd9) {
      return c.json({ error: "invalid_image" }, 400);
    }
    await c.env.DB.prepare(`INSERT INTO client_profile_photos (user_id, version, jpeg)
      SELECT id, ?, ? FROM users WHERE id = ? AND deleted_at IS NULL
      ON CONFLICT(user_id) DO UPDATE SET version = excluded.version, jpeg = excluded.jpeg`)
      .bind(crypto.randomUUID(), jpeg.buffer, c.get("user").id).run();
    return c.json({ ok: true });
  });

  app.delete(PHOTO_PATH, requireRole("customer"), async (c) => {
    await c.env.DB.prepare("DELETE FROM client_profile_photos WHERE user_id = ?").bind(c.get("user").id).run();
    return c.json({ ok: true });
  });

  app.get("/me/visit-ranking", requireRole("customer"), async (c) => {
    const user = c.get("user");
    if (user.role !== "customer") return c.json({ error: "forbidden" }, 403);
    const today = localToday(c.env);
    const month = today.slice(0, 7);
    const [settings, ranking] = await c.env.DB.batch<{ participating: number } | { place: number; firstName: string; mine: number }>([
      c.env.DB.prepare("SELECT visit_ranking_opt_in AS participating FROM users WHERE id = ?").bind(user.id),
      // Keep attendance counts in SQL. Tied participants share a place.
      c.env.DB.prepare(`WITH totals AS (
        SELECT u.id, u.first_name AS firstName, COUNT(*) AS visits
        FROM users u JOIN client_visits v ON v.user_id = u.id
        WHERE u.visit_ranking_opt_in = 1 AND u.deleted_at IS NULL AND TRIM(u.first_name) <> ''
          AND v.status = 'attended' AND v.class_date BETWEEN ? AND ?
        GROUP BY u.id
      )
      SELECT DENSE_RANK() OVER (ORDER BY visits DESC) AS place, firstName, id = ? AS mine
      FROM totals ORDER BY visits DESC, firstName COLLATE NOCASE, id`).bind(`${month}-01`, today, user.id),
    ]);
    c.header("Cache-Control", "private, no-store");
    return c.json({
      participating: (settings.results[0] as { participating: number } | undefined)?.participating === 1,
      entries: (ranking.results as { place: number; firstName: string; mine: number }[]).map(({ place, firstName, mine }) => ({
        place, firstName: String(firstName).trim().split(/\s+/, 1)[0], mine: mine === 1,
      })),
    });
  });

  app.patch("/me/visit-ranking", requireRole("customer"), async (c) => {
    const user = c.get("user");
    if (user.role !== "customer") return c.json({ error: "forbidden" }, 403);
    const b = await c.req.json<{ participating?: unknown }>().catch(() => ({} as { participating?: unknown }));
    if (typeof b.participating !== "boolean") return c.json({ error: "invalid_request" }, 400);
    if (b.participating && !user.firstName?.trim()) return c.json({ error: "invalid_name" }, 400);
    await c.env.DB.prepare("UPDATE users SET visit_ranking_opt_in = ? WHERE id = ? AND deleted_at IS NULL")
      .bind(b.participating ? 1 : 0, user.id).run();
    return c.json({ ok: true });
  });
}
