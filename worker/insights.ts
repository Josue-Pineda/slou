import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { localToday, tz } from "./util";
import { STAMPS_PER_REWARD } from "./rules";
import { RETURNED_SQL } from "./messages";

// "Clientas" on the home screen: who to greet, celebrate or invite today.
// Everything is read from attendance (Fitune import, later Slou's own
// bookings), sales and stamps. A card that suggests a WhatsApp carries a
// trigger key per person and period; once it is logged in message_log
// (sent or skipped) she leaves that card until the next period.

export type InsightKind = "welcome" | "celebrate" | "vip" | "opportunity" | "care" | "info";
export interface InsightPerson { id: string; name: string; phone: string | null; note: string; text?: string; triggerKey?: string; optIn: boolean }
export interface Insight { key: string; kind: InsightKind; icon: string; title: string; subtitle: string; people: InsightPerson[]; more: number; href?: string; action?: string }

const DAY = 86_400_000;
const VIP_CENTS = 150_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const weekdayShort = (d: string) => ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"][new Date(`${d}T12:00:00Z`).getUTCDay()];
const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString("es-MX")}`;
const MAX_PEOPLE = 100; // the screen shows the first few and expands on tap

interface Customer { id: string; first: string | null; last: string | null; phone: string | null; birthday: string | null; optIn: number }
interface Visit { userId: string; date: string; time: string | null; status: "attended" | "booked" }

// Consecutive days with a class, ending today (if she came or is booked today) or yesterday.
export function dayStreak(days: Set<string>, today: string): number {
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

// Consecutive Mon–Sun weeks with at least one class, ending this week or last week.
export function weekStreak(days: Set<string>, today: string): number {
  const weeks = new Set([...days].map(mondayOf));
  let w = mondayOf(today);
  if (!weeks.has(w)) w = addDays(w, -7);
  let n = 0;
  while (weeks.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

export async function insights(env: Env): Promise<{ cards: Insight[]; visits: number }> {
  const db = env.DB;
  const today = localToday(env);
  const off = tz(env);
  const month = today.slice(0, 7);
  const since = addDays(today, -120);
  const [customers, visits, firsts, sales, favorites, stamps, packages, contacted] = await db.batch([
    db.prepare(`SELECT id, first_name AS first, last_name AS last, phone, birthday, marketing_opt_in AS optIn FROM users WHERE google_sub IS NULL AND deleted_at IS NULL`),
    db.prepare(`SELECT user_id AS userId, class_date AS date, class_time AS time, status FROM client_visits
                WHERE class_date >= ? AND (status = 'attended' OR (status = 'booked' AND class_date >= ?)) ORDER BY class_date, class_time`).bind(since, today),
    db.prepare("SELECT user_id AS userId, MIN(class_date) AS first, COUNT(*) AS total FROM client_visits WHERE status = 'attended' GROUP BY user_id"),
    db.prepare(`SELECT customer_id AS userId, SUM(total_cents) AS cents, COUNT(*) AS sales,
                       SUM(CASE WHEN date(created_at, '${off}') >= ? THEN 1 ELSE 0 END) AS recent
                FROM sales WHERE voided_at IS NULL AND customer_id IS NOT NULL GROUP BY customer_id`).bind(addDays(today, -30)),
    db.prepare(`SELECT s.customer_id AS userId, i.name, SUM(i.qty) AS qty FROM sale_items i JOIN sales s ON s.id = i.sale_id
                WHERE s.voided_at IS NULL AND s.customer_id IS NOT NULL AND i.category = 'smoothie' GROUP BY s.customer_id, i.name`),
    db.prepare("SELECT user_id AS userId, SUM(qty) AS balance FROM stamp_events GROUP BY user_id"),
    db.prepare(`SELECT p.user_id AS userId, p.name, p.purchased_on AS purchasedOn,
                       CASE WHEN LOWER(p.name) LIKE '%first time%' THEN ${RETURNED_SQL} ELSE 0 END AS returned FROM client_packages p`),
    db.prepare("SELECT user_id AS userId, trigger_key AS triggerKey FROM message_log WHERE voided_at IS NULL AND trigger_key LIKE 'promo:%'"),
  ]);

  const people = new Map((customers.results as Customer[]).map((u) => [u.id, u]));
  const nameOf = (u: Customer) => [u.first, u.last].filter(Boolean).join(" ") || "Clienta";
  const done = new Set((contacted.results as { userId: string; triggerKey: string }[]).map((r) => `${r.userId}|${r.triggerKey}`));
  const byUser = new Map<string, Visit[]>();
  for (const v of visits.results as Visit[]) if (people.has(v.userId)) byUser.set(v.userId, [...(byUser.get(v.userId) ?? []), v]);
  const first = new Map((firsts.results as { userId: string; first: string; total: number }[]).map((r) => [r.userId, r]));
  const spend = new Map((sales.results as { userId: string; cents: number; sales: number; recent: number }[]).map((r) => [r.userId, r]));
  const fav = new Map<string, { name: string; qty: number }>();
  for (const r of favorites.results as { userId: string; name: string; qty: number }[]) if ((fav.get(r.userId)?.qty ?? 0) < r.qty) fav.set(r.userId, r);
  const balance = new Map((stamps.results as { userId: string; balance: number }[]).map((r) => [r.userId, r.balance]));
  const pkgs = new Map<string, { name: string; purchasedOn: string | null; returned: number }[]>();
  for (const p of packages.results as { userId: string; name: string; purchasedOn: string | null; returned: number }[]) pkgs.set(p.userId, [...(pkgs.get(p.userId) ?? []), p]);
  const attendedDays = (id: string) => new Set((byUser.get(id) ?? []).filter((v) => v.status === "attended" || v.date === today).map((v) => v.date));
  const nextBooking = (id: string) => (byUser.get(id) ?? []).find((v) => v.status === "booked" && v.date >= today);
  const lastAttended = (id: string) => (byUser.get(id) ?? []).filter((v) => v.status === "attended").at(-1)?.date ?? null;
  const when = (v: Visit) => `${v.date === today ? "hoy" : v.date === addDays(today, 1) ? "mañana" : weekdayShort(v.date)}${v.time ? ` ${v.time}` : ""}`;

  const cards: Insight[] = [];
  // A person on a card; with `text`, a suggested WhatsApp that is offered until it is logged for `period`.
  const person = (u: Customer, note: string, text?: { key: string; period: string; body: string }): InsightPerson | null => {
    const triggerKey = text ? `promo:${text.key}:${text.period}` : undefined;
    if (triggerKey && done.has(`${u.id}|${triggerKey}`)) return null;
    return { id: u.id, name: nameOf(u), phone: u.phone, note, optIn: !!u.optIn, ...(text ? { text: text.body.replace("{nombre}", u.first ?? ""), triggerKey } : {}) };
  };
  const push = (c: Omit<Insight, "people" | "more">, list: (InsightPerson | null)[]) => {
    const ok = list.filter((p): p is InsightPerson => !!p);
    if (ok.length) cards.push({ ...c, people: ok.slice(0, MAX_PEOPLE), more: Math.max(0, ok.length - MAX_PEOPLE) });
  };
  const ids = [...people.keys()];

  // 1. First time: her first class is today, coming up, or was this week.
  const newcomers = ids.flatMap((id) => {
    const f = first.get(id);
    const nb = nextBooking(id);
    if (!f && nb) return [{ id, order: nb.date, note: `primera clase ${when(nb)}` }];
    if (f && f.total === 1 && f.first >= addDays(today, -6)) return [{ id, order: f.first, note: f.first === today ? "vino hoy por primera vez" : `primera clase el ${weekdayShort(f.first)}` }];
    return [];
  }).sort((a, b) => a.order.localeCompare(b.order));
  push(
    { key: "welcome", kind: "welcome", icon: "✨", title: `${newcomers.length} ${newcomers.length === 1 ? "clienta nueva" : "clientas nuevas"}`, subtitle: "Primera vez en SLOU: recíbela por su nombre y preséntale la tarjeta de sellos." },
    newcomers.map((n) => person(people.get(n.id)!, n.note, { key: "welcome", period: "once", body: "¡Hola {nombre}! 🤍 Bienvenida a SLOU. Nos dio mucho gusto tenerte en clase; cualquier duda sobre tu paquete o tus reservas, aquí estamos." })),
  );

  // 2. Streaks: consecutive days, and weeks in a row.
  const streaks = ids.map((id) => ({ id, days: dayStreak(attendedDays(id), today), weeks: weekStreak(attendedDays(id), today) }));
  const onFire = streaks.filter((s) => s.days >= 7).sort((a, b) => b.days - a.days);
  push(
    { key: "streak7", kind: "celebrate", icon: "🔥", title: `${onFire.length === 1 ? "1 clienta lleva" : `${onFire.length} clientas llevan`} 7 días seguidos o más`, subtitle: "Una racha así merece un reconocimiento en recepción." },
    onFire.map((s) => person(people.get(s.id)!, `${s.days} días seguidos`, { key: "streak7", period: mondayOf(today), body: `¡{nombre}, ${s.days} días seguidos en SLOU! 🔥 Qué constancia, nos encanta verte. Pasa a recepción, tenemos algo para ti.` })),
  );
  const rolling = streaks.filter((s) => s.days >= 2 && s.days < 7).sort((a, b) => b.days - a.days);
  push(
    { key: "streak", kind: "celebrate", icon: "⚡", title: `${rolling.length} en racha`, subtitle: "Vinieron días seguidos. Un \"¡vas increíble!\" en persona ayuda a que no la corten." },
    rolling.map((s) => person(people.get(s.id)!, `${s.days} días seguidos`)),
  );
  const steady = streaks.filter((s) => s.weeks >= 4 && s.days < 7).sort((a, b) => b.weeks - a.weeks);
  push(
    { key: "weeks", kind: "celebrate", icon: "📅", title: `${steady.length} ${steady.length === 1 ? "constante" : "constantes"}: 4 semanas o más sin faltar`, subtitle: "Vienen cada semana. Son las primeras a quienes ofrecer un paquete más grande." },
    steady.map((s) => person(people.get(s.id)!, `${s.weeks} semanas seguidas`, { key: "weeks", period: month, body: `¡{nombre}, ya son ${s.weeks} semanas seguidas en SLOU! 🤍 Gracias por tu constancia. Si te interesa, te contamos de los paquetes que más te convienen para seguir así.` })),
  );

  // 3. Best customers (top 10 in purchases, or $1,500+ spent) who already booked their next class.
  const ranked = ids
    .map((id) => ({ id, cents: spend.get(id)?.cents ?? 0, packs: pkgs.get(id)?.length ?? 0, next: nextBooking(id) }))
    .filter((r) => r.cents + r.packs > 0)
    .sort((a, b) => b.cents - a.cents || b.packs - a.packs);
  const vip = ranked
    .filter((r, i) => i < 10 || r.cents >= VIP_CENTS)
    .filter((r) => r.next && r.next.date <= addDays(today, 2));
  push(
    { key: "vip", kind: "vip", icon: "⭐", title: `${vip.length} de tus mejores clientas ${vip.length === 1 ? "viene" : "vienen"} pronto`, subtitle: "Están en el top 10 de compras y ya reservaron. Ten listo su favorito." },
    vip.map((r) => person(people.get(r.id)!, [when(r.next!), r.cents ? `${money(r.cents)} en compras` : `${r.packs} paquetes`, fav.get(r.id) ? `favorito: ${fav.get(r.id)!.name}` : ""].filter(Boolean).join(" · "))),
  );

  // 4. Birthdays in the next 7 days.
  const soon = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const birthdays = ids.flatMap((id) => {
    const b = people.get(id)!.birthday;
    const day = b ? soon.find((d) => d.slice(5) === b) : undefined;
    return day ? [{ id, day }] : [];
  }).sort((a, b) => a.day.localeCompare(b.day));
  push(
    { key: "birthday", kind: "celebrate", icon: "🎂", title: `${birthdays.length} ${birthdays.length === 1 ? "cumpleaños" : "cumpleaños"} esta semana`, subtitle: "Un mensaje el día de su cumpleaños se recuerda más que cualquier promoción." },
    birthdays.map((b) => person(people.get(b.id)!, b.day === today ? "¡hoy!" : weekdayShort(b.day) + " " + Number(b.day.slice(8)), { key: "birthday", period: today.slice(0, 4), body: "¡Feliz cumpleaños, {nombre}! 🎂🤍 Todo el equipo de SLOU te manda un abrazo. Pasa por tu regalo en tu próxima clase." })),
  );

  // 5. One or two stamps from a free smoothie, and coming soon or recently.
  const near = ids.flatMap((id) => {
    const left = STAMPS_PER_REWARD - ((balance.get(id) ?? 0) % STAMPS_PER_REWARD);
    const active = nextBooking(id) || (spend.get(id)?.recent ?? 0) > 0;
    return (balance.get(id) ?? 0) > 0 && left <= 2 && active ? [{ id, left }] : [];
  });
  push(
    { key: "near", kind: "opportunity", icon: "🥤", title: `${near.length} a punto de su smoothie gratis`, subtitle: `Les faltan 1 o 2 sellos de ${STAMPS_PER_REWARD}. Recuérdaselo cuando vengan.` },
    near.map((n) => person(people.get(n.id)!, `le ${n.left === 1 ? "falta 1 sello" : "faltan 2 sellos"}`, { key: "near", period: month, body: `¡Hola {nombre}! 🥤 Te ${n.left === 1 ? "falta solo 1 sello" : "faltan 2 sellos"} para tu smoothie gratis en SLOU. ¡Te esperamos!` })),
  );

  // 6. Finished First Time and bought nothing after it.
  const converted = ids.flatMap((id) => {
    const ps = pkgs.get(id) ?? [];
    const ft = ps.find((p) => /first\s*time/i.test(p.name));
    if (!ft || (first.get(id)?.total ?? 0) < 2) return [];
    // She came back on her own (another package, a membership, a platform class): not a lead.
    if (ft.returned) return [];
    const last = lastAttended(id);
    return last && last >= addDays(today, -30) ? [{ id, last }] : [];
  });
  push(
    { key: "firsttime", kind: "opportunity", icon: "🎯", title: `${converted.length} ${converted.length === 1 ? "terminó" : "terminaron"} First Time sin comprar paquete`, subtitle: "Es el mejor momento para ofrecerles su primer paquete con un incentivo." },
    converted.map((r) => person(people.get(r.id)!, `última clase ${r.last === today ? "hoy" : weekdayShort(r.last) + " " + Number(r.last.slice(8))}`, { key: "firsttime", period: month, body: "¡Hola {nombre}! 🤍 Nos encantó tenerte en tus clases First Time. Si quieres seguir, tenemos una promoción especial en tu primer paquete. ¿Te cuento?" })),
  );

  // 7. Regulars who stopped coming: 3+ classes in the 60 days before, none in the last 14, nothing booked.
  const missing = ids.flatMap((id) => {
    const vs = (byUser.get(id) ?? []).filter((v) => v.status === "attended");
    const last = vs.at(-1)?.date;
    if (!last || last >= addDays(today, -14) || last < addDays(today, -60) || nextBooking(id)) return [];
    return vs.filter((v) => v.date >= addDays(today, -74)).length >= 3 ? [{ id, last }] : [];
  });
  push(
    { key: "winback", kind: "care", icon: "💌", title: `${missing.length} ${missing.length === 1 ? "clienta frecuente dejó" : "clientas frecuentes dejaron"} de venir`, subtitle: "Venían seguido y llevan más de 2 semanas sin clase. Un mensaje a tiempo las regresa." },
    missing.map((r) => person(people.get(r.id)!, `última clase hace ${Math.round((Date.parse(today) - Date.parse(r.last)) / DAY)} días`, { key: "winback", period: month, body: "¡Hola {nombre}! 🤍 Te extrañamos en SLOU. Cuando quieras volver, tenemos un lugar para ti; si te sirve, te ayudamos a reservar." })),
  );

  // 8. Cross-sell: they take classes and never bought a smoothie, or buy smoothies and never took a class.
  const noSmoothie = ids.filter((id) => !spend.get(id) && (byUser.get(id) ?? []).filter((v) => v.status === "attended" && v.date >= addDays(today, -30)).length >= 3);
  push(
    { key: "trysmoothie", kind: "opportunity", icon: "🍓", title: `${noSmoothie.length} ${noSmoothie.length === 1 ? "viene" : "vienen"} a clase y nunca han comprado smoothie`, subtitle: "Ofrécele probar uno después de clase: con su tarjeta empieza a juntar sellos." },
    noSmoothie.map((id) => person(people.get(id)!, `${(byUser.get(id) ?? []).filter((v) => v.status === "attended" && v.date >= addDays(today, -30)).length} clases este mes`, { key: "trysmoothie", period: month, body: "¡Hola {nombre}! 🍓 ¿Ya probaste nuestros smoothies de SLOU? Con tu tarjeta cada uno suma un sello y el 8º es gratis. Te esperamos después de clase." })),
  );
  const noClass = ids.filter((id) => (spend.get(id)?.sales ?? 0) >= 2 && !first.get(id) && !nextBooking(id));
  push(
    { key: "tryclass", kind: "opportunity", icon: "🧘", title: `${noClass.length} ${noClass.length === 1 ? "compra" : "compran"} smoothies pero no toma${noClass.length === 1 ? "" : "n"} clase`, subtitle: "Ya conocen SLOU. Invítalas a su primera clase con el paquete First Time." },
    noClass.map((id) => person(people.get(id)!, `${spend.get(id)!.sales} compras · ${money(spend.get(id)!.cents)}`, { key: "tryclass", period: month, body: "¡Hola {nombre}! 🧘 Gracias por tus visitas a SLOU. ¿Te gustaría probar una clase? Nuestro paquete First Time incluye 2 clases para que conozcas el estudio." })),
  );

  const recent = (visits.results as Visit[]).filter((v) => v.date >= addDays(today, -30)).length;
  if (!recent) {
    cards.push({
      key: "import", kind: "info", icon: "📥", title: "Sin asistencias recientes", people: [], more: 0, href: "/staff/mensajes", action: "Importar de Fitune",
      subtitle: "Las primeras visitas, rachas y reservas salen de las asistencias. Importa el reporte de Fitune para verlas.",
    });
  }
  return { cards, visits: recent };
}

export function registerInsightRoutes(app: Hono<AppEnv>) {
  app.get("/staff/insights", requireRole("staff"), async (c) => c.json(await insights(c.env)));
}
