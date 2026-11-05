import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isDate, localToday } from "./util";

// A class's group determines booking eligibility; the studio keeps its NULL source.
export async function classCatalogs(env: Env) {
  const [types, groups, studio, rates] = await env.DB.batch([
    env.DB.prepare("SELECT id, name, active, description, duration_minutes AS durationMinutes, level, image_url AS imageUrl FROM class_types ORDER BY name"),
    env.DB.prepare("SELECT id, name, active FROM income_sources WHERE class_rate_cents IS NOT NULL ORDER BY name"),
    env.DB.prepare("SELECT value AS name FROM studio_settings WHERE key = 'studio_class_group_name'"),
    env.DB.prepare("SELECT source_id AS sourceId, starts_on AS startsOn, rate_cents AS rateCents FROM class_group_rates ORDER BY starts_on DESC"),
  ]);
  return { today: localToday(env), types: types.results, groups: [{ id: "studio", name: (studio.results[0] as { name: string }).name, active: 1 }, ...(groups.results as { id: string; name: string; active: number }[])], rates: rates.results };
}

export async function resolveClassType(env: Env, id: unknown, legacyName?: unknown, currentId?: string | null) {
  if (id !== undefined && typeof id !== "string") return null;
  if (legacyName !== undefined && legacyName !== null && typeof legacyName !== "string") return null;
  const row = await env.DB.prepare(`SELECT id, name, active FROM class_types WHERE ${id !== undefined ? "id = ?" : typeof legacyName === "string" && legacyName.trim() ? "name = ? COLLATE NOCASE" : "id = 'class-default'"}`)
    .bind(...(id !== undefined ? [id] : typeof legacyName === "string" && legacyName.trim() ? [legacyName.trim()] : []))
    .first<{ id: string; name: string; active: number }>();
  return row && (row.active === 1 || row.id === currentId) ? row : null;
}

export async function validClassGroup(env: Env, source: unknown, current?: string | null) {
  if (source === undefined || source === null || source === "") return true;
  if (typeof source !== "string") return false;
  return !!await env.DB.prepare("SELECT 1 FROM income_sources WHERE id = ? AND class_rate_cents IS NOT NULL AND (active = 1 OR id = ?)").bind(source, current ?? null).first();
}

// Resolve by the date of the class, never by the date the report is opened.
export const classGroupRateSQL = (date = "k.class_date") => `(SELECT r.rate_cents FROM class_group_rates r WHERE r.source_id = s.id AND r.starts_on <= ${date} ORDER BY r.starts_on DESC LIMIT 1)`;
export const CLASS_GROUP_RATE_SQL = classGroupRateSQL();

export function registerClassCatalogRoutes(app: Hono<AppEnv>) {
  app.get("/staff/classes/catalogs", requireRole("staff"), async (c) => {
    const data = await classCatalogs(c.env);
    if (c.get("user").role !== "admin") return c.json({ ...data, rates: [], groups: data.groups.map(({ id, name, active }) => ({ id, name, active })) });
    return c.json(data);
  });
  for (const kind of ["types", "groups"] as const) {
    const save = async (c: import("hono").Context<AppEnv>, creating: boolean) => {
      const b = await c.req.json<{ name?: unknown; active?: unknown; rateCents?: unknown; startsOn?: unknown; description?: unknown; durationMinutes?: unknown; level?: unknown; imageUrl?: unknown }>();
      const id = creating ? crypto.randomUUID() : c.req.param("id");
      const studio = kind === "groups" && id === "studio";
      const table = kind === "types" ? "class_types" : "income_sources";
      const current = studio ? { id } : await c.env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?${kind === "groups" ? " AND class_rate_cents IS NOT NULL" : ""}`).bind(id).first();
      if (!creating && !current) return c.json({ error: "not_found" }, 404);
      const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
      if (!name || name.length > 40) return c.json({ error: "invalid_name" }, 400);
      if (b.active !== undefined && typeof b.active !== "boolean") return c.json({ error: "invalid_setting" }, 400);
      if ((studio || id === "class-default") && b.active === false) return c.json({ error: "default_required" }, 400);
      const duplicate = await c.env.DB.prepare(kind === "groups"
        ? "SELECT id FROM income_sources WHERE name = ? COLLATE NOCASE AND id <> ? UNION ALL SELECT 'studio' FROM studio_settings WHERE key = 'studio_class_group_name' AND value = ? COLLATE NOCASE AND ? <> 'studio'"
        : "SELECT id FROM class_types WHERE name = ? COLLATE NOCASE AND id <> ?")
        .bind(...(kind === "groups" ? [name, id, name, id] : [name, id])).first();
      if (duplicate) return c.json({ error: "catalog_exists" }, 409);
      const stmts: D1PreparedStatement[] = [];
      if (studio) {
        if (b.rateCents !== undefined) return c.json({ error: "invalid_rate" }, 400);
        stmts.push(c.env.DB.prepare("UPDATE studio_settings SET value = ? WHERE key = 'studio_class_group_name'").bind(name));
      } else if (kind === "types") {
        for (const [key, max] of [["description", 2000], ["level", 60], ["imageUrl", 500]] as const) {
          if (b[key] !== undefined && b[key] !== null && (typeof b[key] !== "string" || (b[key] as string).length > max)) return c.json({ error: "invalid_setting" }, 400);
        }
        if (b.durationMinutes != null && (!Number.isInteger(b.durationMinutes) || Number(b.durationMinutes) < 5 || Number(b.durationMinutes) > 240)) return c.json({ error: "invalid_setting" }, 400);
        if (b.imageUrl && !/^https:\/\/[^\s]+$/.test(String(b.imageUrl))) return c.json({ error: "invalid_setting" }, 400);
        stmts.push(creating
          ? c.env.DB.prepare("INSERT INTO class_types (id, name, active) VALUES (?, ?, ?)").bind(id, name, b.active === false ? 0 : 1)
          : c.env.DB.prepare("UPDATE class_types SET name = ?, active = COALESCE(?, active) WHERE id = ?").bind(name, b.active === undefined ? null : b.active ? 1 : 0, id));
        for (const [key, column] of [["description", "description"], ["durationMinutes", "duration_minutes"], ["level", "level"], ["imageUrl", "image_url"]] as const) {
          if (b[key] !== undefined) stmts.push(c.env.DB.prepare(`UPDATE class_types SET ${column} = ? WHERE id = ?`).bind(b[key] === "" ? null : b[key], id));
        }
      } else {
        if (creating || b.rateCents !== undefined) {
          if (!Number.isInteger(b.rateCents) || (b.rateCents as number) < 0 || (b.rateCents as number) > 100_000_000 || !isDate(b.startsOn)) return c.json({ error: "invalid_rate" }, 400);
        }
        stmts.push(creating
          ? c.env.DB.prepare("INSERT INTO income_sources (id, name, kind, active, class_rate_cents, created_at) VALUES (?, ?, 'other', ?, ?, ?)").bind(id, name, b.active === false ? 0 : 1, b.rateCents, now())
          : c.env.DB.prepare("UPDATE income_sources SET name = ?, active = COALESCE(?, active) WHERE id = ?").bind(name, b.active === undefined ? null : b.active ? 1 : 0, id));
        if (b.rateCents !== undefined) stmts.push(c.env.DB.prepare("INSERT INTO class_group_rates (source_id, starts_on, rate_cents) VALUES (?, ?, ?) ON CONFLICT (source_id, starts_on) DO UPDATE SET rate_cents = excluded.rate_cents").bind(id, b.startsOn, b.rateCents));
      }
      try { await c.env.DB.batch(stmts); }
      catch (e) { if (String(e).includes("UNIQUE")) return c.json({ error: "catalog_exists" }, 409); throw e; }
      return c.json({ id });
    };
    app.post(`/admin/classes/${kind}`, requireRole("admin"), (c) => save(c, true));
    app.patch(`/admin/classes/${kind}/:id`, requireRole("admin"), (c) => save(c, false));
  }
}
