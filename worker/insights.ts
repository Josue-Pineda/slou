import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { localToday } from "./util";
import { RETURNED_SQL } from "./messages";

// "Clientas" on the home screen, kept to what matters most: who bought the
// First Time package this month, and who finished it and did not buy again.
// Data comes from the Fitune import (later, Slou's own sales of packages).
// A suggested WhatsApp is logged in message_log with a trigger key per person
// and period; once sent or skipped she leaves the card until the next period.

export type InsightKind = "welcome" | "celebrate" | "vip" | "opportunity" | "care" | "info";
// `ask`: the card collects something about her right there: her phone, or whether it exists.
export interface InsightPerson { id: string; name: string; phone: string | null; note: string; text?: string; triggerKey?: string; optIn: boolean; ask?: "phone" | "check" }
export interface Insight { key: string; kind: InsightKind; icon: string; title: string; subtitle: string; people: InsightPerson[]; more: number; href?: string; action?: string }

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
const FIRST_TIME_CREDITS = 2;
const FIRST_TIME_DAYS = 14;
// The studio's goal: a third of First Time clients buy again (26-oct-2026; it was 21 %).
export const FIRST_TIME_GOAL = 0.33;

interface FirstTime {
  userId: string; first: string | null; last: string | null; phone: string | null; optIn: number;
  packageId: string; purchasedOn: string | null; expiresOn: string | null; used: number; firstClass: string | null; lastClass: string | null; returned: number;
}

export interface Goal { rate: number; target: number; converted: number; total: number; monthRate: number | null }

export async function insights(env: Env): Promise<{ cards: Insight[]; visits: number; goal: Goal | null }> {
  const db = env.DB;
  const today = localToday(env);
  const month = today.slice(0, 7);
  const soon = addDays(today, 2), recentFrom = addDays(today, -21);
  const [packs, contacted, recent, noPhone, toCheck, renew] = await db.batch([
    db.prepare(`SELECT u.id AS userId, u.first_name AS first, u.last_name AS last, u.phone, u.marketing_opt_in AS optIn,
                       p.id AS packageId, p.purchased_on AS purchasedOn, p.expires_on AS expiresOn,
                       (SELECT COUNT(*) FROM client_visits v WHERE v.package_id = p.id AND v.status = 'attended') AS used,
                       (SELECT MIN(v.class_date) FROM client_visits v WHERE v.package_id = p.id AND v.status = 'attended') AS firstClass,
                       (SELECT MAX(v.class_date) FROM client_visits v WHERE v.package_id = p.id AND v.status = 'attended') AS lastClass,
                       ${RETURNED_SQL} AS returned
                FROM client_packages p JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
                WHERE LOWER(p.name) LIKE '%first time%'`),
    db.prepare("SELECT user_id AS userId, trigger_key AS triggerKey FROM message_log WHERE voided_at IS NULL AND trigger_key LIKE 'promo:%'"),
    db.prepare("SELECT COUNT(*) AS n FROM client_visits WHERE class_date >= ?").bind(addDays(today, -30)),
    // Coming soon or came lately, and no phone (or a phone WhatsApp said does not exist).
    db.prepare(`SELECT u.id, u.first_name AS first, u.last_name AS last, u.phone, u.phone_status AS status,
                       (SELECT MIN(v.class_date || ' ' || COALESCE(v.class_time, '')) FROM client_visits v WHERE v.user_id = u.id AND v.status = 'booked' AND v.class_date BETWEEN ?1 AND ?2) AS next,
                       (SELECT MAX(v.class_date) FROM client_visits v WHERE v.user_id = u.id AND v.status = 'attended') AS last_visit
                FROM users u WHERE u.google_sub IS NULL AND u.deleted_at IS NULL AND (u.phone IS NULL OR u.phone_status = 'invalid')
                  AND EXISTS (SELECT 1 FROM client_visits v WHERE v.user_id = u.id AND v.class_date >= ?3 AND v.class_date <= ?2)`).bind(today, soon, recentFrom),
    // New cards (made in the app or at the counter) whose phone nobody checked yet.
    db.prepare(`SELECT u.id, u.first_name AS first, u.last_name AS last, u.phone, u.created_at AS createdAt FROM users u
                WHERE u.google_sub IS NULL AND u.deleted_at IS NULL AND u.phone IS NOT NULL AND u.phone_status IS NULL
                  AND u.external_source IS NULL AND u.created_at >= ? ORDER BY u.created_at DESC LIMIT 50`).bind(`${addDays(today, -30)}T00:00:00Z`),
    // Her current package is about to run out: one class left or it expires within 7 days, and nothing bought after it.
    db.prepare(`SELECT u.id, u.first_name AS first, u.last_name AS last, u.phone, u.marketing_opt_in AS optIn, p.id AS packageId, p.name,
                       p.credits_total AS credits, p.expires_on AS expiresOn,
                       (SELECT COUNT(*) FROM client_visits v WHERE v.package_id = p.id AND v.status = 'attended') AS used
                FROM client_packages p JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
                WHERE LOWER(p.name) NOT LIKE '%first time%' AND p.expires_on >= ?1
                  AND NOT EXISTS (SELECT 1 FROM client_packages q WHERE q.user_id = p.user_id AND q.id <> p.id AND COALESCE(q.purchased_on, '') > COALESCE(p.purchased_on, ''))`).bind(today),
  ]);
  const done = new Set((contacted.results as { userId: string; triggerKey: string }[]).map((r) => `${r.userId}|${r.triggerKey}`));
  const name = (r: FirstTime) => [r.first, r.last].filter(Boolean).join(" ") || "Clienta";
  // When she got it: the purchase date, or her first class when only the classes are known.
  const boughtOn = (r: FirstTime) => r.purchasedOn ?? r.firstClass;
  // One row per client: her latest First Time; she "came back" if any of them did.
  const latest = new Map<string, FirstTime>();
  for (const r of packs.results as FirstTime[]) {
    const prev = latest.get(r.userId);
    if (!prev || (boughtOn(r) ?? "") > (boughtOn(prev) ?? "")) latest.set(r.userId, { ...r, returned: r.returned || prev?.returned || 0 });
    else prev.returned = prev.returned || r.returned;
  }
  const rows = [...latest.values()];
  // Fitune's "2 semanas" when the purchase (and its expiry) is not in the report.
  const expiry = (r: FirstTime) => r.expiresOn ?? (boughtOn(r) ? addDays(boughtOn(r)!, FIRST_TIME_DAYS) : null);
  const cards: Insight[] = [];

  // 1. Bought First Time this month, and how each one is going.
  const thisMonth = rows.filter((r) => (boughtOn(r) ?? "").startsWith(month)).sort((a, b) => (boughtOn(b) ?? "").localeCompare(boughtOn(a) ?? ""));
  if (thisMonth.length) {
    const back = thisMonth.filter((r) => r.returned).length;
    cards.push({
      key: "ft_month", kind: "welcome", icon: "✨", more: 0,
      title: `${thisMonth.length} ${thisMonth.length === 1 ? "compró" : "compraron"} SLOU First Time este mes`,
      subtitle: `${back} ya ${back === 1 ? "volvió" : "volvieron"} a comprar · ${thisMonth.filter((r) => !r.returned && r.used < FIRST_TIME_CREDITS).length} con clases por usar.`,
      people: thisMonth.map((r) => ({
        id: r.userId, name: name(r), phone: r.phone, optIn: !!r.optIn,
        note: [`compró ${short(boughtOn(r)!)}`, `${Math.min(r.used, FIRST_TIME_CREDITS)} de ${FIRST_TIME_CREDITS} clases`, r.returned ? "✓ volvió a comprar" : ""].filter(Boolean).join(" · "),
      })),
    });
  }

  // 2. Finished First Time (both classes, or it expired) and did not buy anything after it.
  const lost = rows
    .filter((r) => !r.returned && (r.used >= FIRST_TIME_CREDITS || (expiry(r) !== null && expiry(r)! < today)))
    .filter((r) => !done.has(`${r.userId}|promo:firsttime:${r.packageId}`))
    .sort((a, b) => (b.lastClass ?? boughtOn(b) ?? "").localeCompare(a.lastClass ?? boughtOn(a) ?? ""));
  if (lost.length) {
    cards.push({
      key: "ft_lost", kind: "care", icon: "💌", more: 0,
      title: `${lost.length} no ${lost.length === 1 ? "volvió" : "volvieron"} a comprar después de First Time`,
      subtitle: "Terminaron su First Time y no han comprado otro paquete ni vuelto a clase. Es el mejor momento para ofrecerles su primer paquete.",
      people: lost.map((r) => ({
        id: r.userId, name: name(r), phone: r.phone, optIn: !!r.optIn,
        note: r.lastClass ? `${r.used < FIRST_TIME_CREDITS ? `usó ${r.used} de ${FIRST_TIME_CREDITS} · ` : ""}última clase ${short(r.lastClass)} · ${Math.round((Date.parse(today) - Date.parse(r.lastClass)) / DAY)} días` : `venció ${short(expiry(r)!)} sin usarlo`,
        triggerKey: `promo:firsttime:${r.packageId}`,
        text: `¡Hola ${(r.first ?? "").trim().split(/\s+/)[0]}! 🤍 Nos encantó tenerte en tus clases First Time en SLOU. Si quieres seguir, tenemos una promoción especial en tu primer paquete. ¿Te cuento?`,
      })),
    });
  }

  // 3. Packages about to run out: the moment to offer the renewal.
  type Renew = { id: string; first: string | null; last: string | null; phone: string | null; optIn: number; packageId: string; name: string; credits: number | null; expiresOn: string; used: number };
  const ending = (renew.results as Renew[])
    .map((r) => ({ ...r, left: r.credits === null ? null : Math.max(0, r.credits - r.used) }))
    .filter((r) => (r.left !== null && r.left <= 1) || r.expiresOn <= addDays(today, 7))
    .filter((r) => !done.has(`${r.id}|promo:renew:${r.packageId}`))
    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  if (ending.length) {
    cards.push({
      key: "renew", kind: "opportunity", icon: "🔁", more: 0,
      title: `${ending.length} ${ending.length === 1 ? "paquete está" : "paquetes están"} por terminarse`,
      subtitle: "Les queda una clase o se les vence esta semana. Ofrécele renovar antes de que deje de venir.",
      people: ending.map((r) => ({
        id: r.id, name: [r.first, r.last].filter(Boolean).join(" ") || "Clienta", phone: r.phone, optIn: !!r.optIn,
        note: [r.name, r.left !== null ? (r.left === 0 ? "sin clases" : `le ${r.left === 1 ? "queda 1 clase" : `quedan ${r.left} clases`}`) : "", `vence ${short(r.expiresOn)}`].filter(Boolean).join(" · "),
        triggerKey: `promo:renew:${r.packageId}`,
        text: `¡Hola ${(r.first ?? "").trim().split(/\s+/)[0]}! 🤍 Tu paquete ${r.name} de SLOU ${r.left === 0 ? "ya se usó completo" : `vence el ${short(r.expiresOn)}`}. ¿Te ayudamos a renovarlo para que no pierdas tu lugar?`,
      })),
    });
  }

  // 4. Phones: ask the ones coming soon (or who came lately) for theirs, and check new ones exist.
  type NoPhone = { id: string; first: string | null; last: string | null; phone: string | null; status: string | null; next: string | null; last_visit: string | null };
  const ask = (noPhone.results as NoPhone[]).sort((a, b) => (a.next ?? "9").localeCompare(b.next ?? "9") || (b.last_visit ?? "").localeCompare(a.last_visit ?? ""));
  if (ask.length) {
    cards.push({
      key: "phones", kind: "info", icon: "📱", more: 0,
      title: `Pide el teléfono a ${ask.length} ${ask.length === 1 ? "clienta" : "clientas"}`,
      subtitle: "Vienen pronto o vinieron hace poco y no tenemos su celular. Sin él no le llega ningún WhatsApp.",
      people: ask.map((r) => ({
        id: r.id, name: [r.first, r.last].filter(Boolean).join(" ") || "Clienta", phone: null, optIn: false, ask: "phone" as const,
        note: [r.status === "invalid" ? "su número no existe en WhatsApp" : "", r.next ? `viene ${r.next.slice(0, 10) === today ? "hoy" : short(r.next.slice(0, 10))}${r.next.slice(11) ? ` ${r.next.slice(11)}` : ""}` : r.last_visit ? `vino el ${short(r.last_visit)}` : ""].filter(Boolean).join(" · "),
      })),
    });
  }
  type Check = { id: string; first: string | null; last: string | null; phone: string; createdAt: string };
  const check = toCheck.results as Check[];
  if (check.length) {
    cards.push({
      key: "phone_check", kind: "info", icon: "✅", more: 0,
      title: `Verifica ${check.length === 1 ? "1 teléfono nuevo" : `${check.length} teléfonos nuevos`}`,
      subtitle: "Ábrelo en WhatsApp: si el chat abre, existe; si WhatsApp dice que no está en WhatsApp, márcalo para pedirlo otra vez.",
      people: check.map((r) => ({
        id: r.id, name: [r.first, r.last].filter(Boolean).join(" ") || "Clienta", phone: r.phone, optIn: false, ask: "check" as const,
        note: `se registró el ${short(r.createdAt.slice(0, 10))}`,
        text: `¡Hola ${(r.first ?? "").trim().split(/\s+/)[0]}! 🤍 Bienvenida a SLOU. Este es el WhatsApp del estudio: por aquí te avisamos de tus clases y tus sellos.`,
      })),
    });
  }

  const visits = (recent.results[0] as { n: number }).n;
  if (!visits) {
    cards.push({
      key: "import", kind: "info", icon: "📥", title: "Sin asistencias recientes", people: [], more: 0, href: "/staff/mensajes?tab=import", action: "Importar de Fitune",
      subtitle: "Las compras de First Time y quién volvió salen de los reportes de Fitune. Importa los más recientes para verlas.",
    });
  }
  // First Time conversion against the goal: of everyone who bought it, how many bought again.
  const all = [...latest.values()].filter((r) => r.used > 0 || r.returned);
  const monthAll = all.filter((r) => (boughtOn(r) ?? "").startsWith(month));
  const goal: Goal | null = all.length ? {
    rate: all.filter((r) => r.returned).length / all.length, target: FIRST_TIME_GOAL,
    converted: all.filter((r) => r.returned).length, total: all.length,
    monthRate: monthAll.length ? monthAll.filter((r) => r.returned).length / monthAll.length : null,
  } : null;
  return { cards, visits, goal };
}

export function registerInsightRoutes(app: Hono<AppEnv>) {
  app.get("/staff/insights", requireRole("staff"), async (c) => c.json(await insights(c.env)));
}
