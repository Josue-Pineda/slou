import type { Context } from "hono";
import { now } from "./db";
import type { AppEnv } from "./env";
import { endOfPayrollWeek, isPayrollDate, validPayrollEdits, type PayrollEdit } from "./payroll-projection";

type Ctx = Context<AppEnv>;
type Summary = { id: string; name: string; date: string; view: "week" | "month"; version: number; updatedAt: string };
const COLUMNS = "id, name, date, view, version, updated_at AS updatedAt";

export async function readPayrollScenarios(c: Ctx, id: string) {
  const db = c.env.DB, userId = c.get("user").id;
  c.header("Cache-Control", "no-store");
  if (!id) {
    const { results } = await db.prepare(`SELECT ${COLUMNS} FROM payroll_scenarios WHERE user_id = ? ORDER BY updated_at DESC, id`)
      .bind(userId).all<Summary>();
    return c.json({ scenarios: results });
  }
  const row = await db.prepare(`SELECT ${COLUMNS}, edits_json AS editsJson FROM payroll_scenarios WHERE user_id = ? AND id = ?`)
    .bind(userId, id).first<Summary & { editsJson: string }>();
  if (!row) return c.json({ error: "not_found" }, 404);
  const { editsJson, ...scenario } = row;
  return c.json({ ...scenario, edits: JSON.parse(editsJson) as Record<string, PayrollEdit[]> });
}

export async function payrollScenariosForWeek(db: D1Database, userId: string, week: string) {
  const { results } = await db.prepare(`SELECT id, name, version, json_extract(edits_json, ?) AS editsJson
    FROM payroll_scenarios WHERE user_id = ? ORDER BY updated_at DESC, id`)
    .bind(`$."${week}"`, userId).all<{ id: string; name: string; version: number; editsJson: string | null }>();
  return results.map(({ editsJson, ...row }) => ({ ...row, edits: editsJson ? JSON.parse(editsJson) as PayrollEdit[] : [] }));
}

export async function savePayrollScenario(c: Ctx) {
  const body = await c.req.json<Partial<Summary> & { edits?: unknown }>().catch(() => null);
  if (!body || typeof body.name !== "string") return c.json({ error: "invalid_payroll_scenario_name" }, 400);
  const name = body.name.trim().replace(/\s+/g, " ").normalize("NFC");
  if (!name || name.length > 80) return c.json({ error: "invalid_payroll_scenario_name" }, 400);
  const { date, view, edits, id, version } = body;
  if (!isPayrollDate(date) || (view !== "week" && view !== "month") || !edits || typeof edits !== "object" || Array.isArray(edits)) {
    return c.json({ error: "invalid_payroll_scenario" }, 400);
  }
  const clean: Record<string, PayrollEdit[]> = {};
  for (const [week, entries] of Object.entries(edits)) {
    if (!isPayrollDate(week) || new Date(`${week}T00:00:00Z`).getUTCDay() !== 1 || !validPayrollEdits(entries, week, endOfPayrollWeek(week))) {
      return c.json({ error: "invalid_payroll_scenario" }, 400);
    }
    if (entries.length) clean[week] = entries.map(({ id, teacherId, people, date, time }) => ({ id, teacherId, people, date, time }));
  }
  const editsJson = JSON.stringify(clean);
  if (editsJson.length > 250_000) return c.json({ error: "payroll_scenario_too_large" }, 400);
  const db = c.env.DB, userId = c.get("user").id;
  const fields = [name, name.toLocaleLowerCase("es-MX"), date, view, editsJson, now()];
  c.header("Cache-Control", "no-store");
  try {
    if (id === undefined && version === undefined) {
      const row = await db.prepare(`INSERT INTO payroll_scenarios (id, user_id, name, name_key, date, view, edits_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${COLUMNS}`).bind(crypto.randomUUID(), userId, ...fields).first<Summary>();
      return c.json(row!);
    }
    if (typeof id !== "string" || !Number.isInteger(version)) return c.json({ error: "invalid_payroll_scenario" }, 400);
    const row = await db.prepare(`UPDATE payroll_scenarios SET name = ?, name_key = ?, date = ?, view = ?, edits_json = ?,
      updated_at = ?, version = version + 1 WHERE user_id = ? AND id = ? AND version = ? RETURNING ${COLUMNS}`)
      .bind(...fields, userId, id, version).first<Summary>();
    if (row) return c.json(row);
    const existing = await db.prepare("SELECT 1 FROM payroll_scenarios WHERE user_id = ? AND id = ?").bind(userId, id).first();
    return existing ? c.json({ error: "payroll_scenario_conflict" }, 409) : c.json({ error: "not_found" }, 404);
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(String(error))) return c.json({ error: "payroll_scenario_name_taken" }, 409);
    throw error;
  }
}
