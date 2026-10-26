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
export interface InsightPerson { id: string; name: string; phone: string | null; note: string; text?: string; triggerKey?: string; optIn: boolean }
export interface Insight { key: string; kind: InsightKind; icon: string; title: string; subtitle: string; people: InsightPerson[]; more: number; href?: string; action?: string }

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
const FIRST_TIME_CREDITS = 2;
const FIRST_TIME_DAYS = 14;

interface FirstTime {
  userId: string; first: string | null; last: string | null; phone: string | null; optIn: number;
  packageId: string; purchasedOn: string | null; expiresOn: string | null; used: number; firstClass: string | null; lastClass: string | null; returned: number;
}

export async function insights(env: Env): Promise<{ cards: Insight[]; visits: number }> {
  const db = env.DB;
  const today = localToday(env);
  const month = today.slice(0, 7);
  const [packs, contacted, recent] = await db.batch([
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

  const visits = (recent.results[0] as { n: number }).n;
  if (!visits) {
    cards.push({
      key: "import", kind: "info", icon: "📥", title: "Sin asistencias recientes", people: [], more: 0, href: "/staff/mensajes?tab=import", action: "Importar de Fitune",
      subtitle: "Las compras de First Time y quién volvió salen de los reportes de Fitune. Importa los más recientes para verlas.",
    });
  }
  return { cards, visits };
}

export function registerInsightRoutes(app: Hono<AppEnv>) {
  app.get("/staff/insights", requireRole("staff"), async (c) => c.json(await insights(c.env)));
}
