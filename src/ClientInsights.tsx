import { useCallback, useEffect, useState } from "react";
import { Check, HeartHandshake, Info, PartyPopper, Sparkles, Star, TrendingUp, type LucideIcon } from "lucide-react";
import { api, errorText } from "./api";
import { useRefreshOnReturn, useToast } from "./ui";

// "Clientas" on the home screen: who to welcome, celebrate or invite today.
// A suggested WhatsApp opens with the text ready; once sent (or skipped) she
// leaves that card until the next period, with "Deshacer".

type Kind = "welcome" | "celebrate" | "vip" | "opportunity" | "care" | "info";
interface Person { id: string; name: string; phone: string | null; note: string; text?: string; triggerKey?: string; optIn: boolean; ask?: "phone" | "check" }
interface Goal { rate: number; target: number; converted: number; total: number; monthRate: number | null }
interface Card { key: string; kind: Kind; icon: string; title: string; subtitle: string; people: Person[]; more: number; href?: string; action?: string }

// One line icon per kind of card (the server's emoji is not shown).
const KIND_ICON: Record<Kind, LucideIcon> = { welcome: Sparkles, celebrate: PartyPopper, vip: Star, opportunity: TrendingUp, care: HeartHandshake, info: Info };
const KindIcon = ({ kind }: { kind: Kind }) => { const I = KIND_ICON[kind] ?? Info; return <I />; };

const waLink = (phone: string, text: string) => `https://wa.me/52${phone}?text=${encodeURIComponent(text)}`;
const PROMO: Kind[] = ["opportunity", "care"];
const SHOW = 5;

export default function ClientInsights() {
  const toast = useToast();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const load = useCallback(() => { api<{ cards: Card[]; goal: Goal | null }>("/staff/insights").then((d) => { setCards(d.cards); setGoal(d.goal); }).catch(() => setCards([])); }, []);
  useEffect(load, [load]);
  useRefreshOnReturn(load);

  const undo = (id: string) => () => api(`/staff/messages/${id}/void`, { method: "POST" }).then(load).catch((e) => toast(errorText(e), "error"));
  const log = async (p: Person, status: "sent" | "skipped") => {
    try {
      const { id } = await api<{ id: string }>("/staff/messages/log", { method: "POST", body: { userId: p.id, triggerKey: p.triggerKey, text: p.text, status } });
      toast(status === "sent" ? `Mensaje a ${p.name} registrado` : `${p.name}: omitida`, "ok", { label: "Deshacer", run: undo(id) });
      load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  };
  const send = (p: Person) => {
    // Open WhatsApp inside the tap itself (popup blockers), then record it.
    window.open(waLink(p.phone!, p.text!), "_blank", "noopener");
    log(p, "sent");
  };

  const savePhone = (p: Person) =>
    api("/staff/messages/phone", { method: "POST", body: { userId: p.id, phone: phones[p.id] ?? "" } })
      .then(() => { toast(`Teléfono de ${p.name} guardado`); setPhones({ ...phones, [p.id]: "" }); load(); })
      .catch((e) => toast(errorText(e), "error"));
  const checked = (p: Person, status: "verified" | "invalid") =>
    api("/staff/messages/phone-check", { method: "POST", body: { userId: p.id, status } })
      .then(() => { toast(status === "verified" ? `${p.name}: teléfono verificado` : `${p.name}: hay que pedirle otro teléfono`); load(); })
      .catch((e) => toast(errorText(e), "error"));
  const pct = (n: number) => `${Math.round(n * 100)}\u00a0%`;

  if (!cards?.length && !goal) return null;
  return (
    <section aria-label="Clientas">
      <h2 className="tag section-title">Clientas</h2>
      {goal ? (
        <div className={goal.rate >= goal.target ? "goal met" : "goal"} role="group" aria-label="Meta de conversión de First Time">
          <div className="goal-head"><span>Vuelven a comprar después de First Time</span><strong>{pct(goal.rate)}</strong></div>
          <div className="goal-track" aria-hidden="true"><span className="goal-fill" style={{ width: `${Math.min(100, (goal.rate / goal.target) * 100)}%` }} /></div>
          <p className="muted small-note">{goal.converted} de {goal.total} clientas · meta {pct(goal.target)}{goal.monthRate !== null ? ` · este mes ${pct(goal.monthRate)}` : ""}</p>
        </div>
      ) : null}
      <div className="insights">
        {(cards ?? []).map((c) => (
          <article key={c.key} className={`insight ${c.kind}`}>
            <header>
              <span className="insight-icon" aria-hidden="true"><KindIcon kind={c.kind} /></span>
              <div>
                <h3>{c.title}</h3>
                <p className="muted small-note">{c.subtitle}</p>
              </div>
            </header>
            {c.people.length ? (
              <ul className="insight-people">
                {(open[c.key] ? c.people : c.people.slice(0, SHOW)).map((p) => (
                  <li key={p.id}>
                    <span className="who"><strong>{p.name}</strong><span className="muted small-note">{p.note}{PROMO.includes(c.kind) && !p.optIn ? " · no aceptó promos" : ""}</span></span>
                    {p.ask === "phone" ? (
                      <form className="insight-actions" onSubmit={(e) => { e.preventDefault(); savePhone(p); }}>
                        <input id={`ph-${p.id}`} className="phone-input" type="tel" inputMode="tel" placeholder="10 dígitos" aria-label={`Celular de ${p.name}`} value={phones[p.id] ?? ""} onChange={(e) => setPhones({ ...phones, [p.id]: e.target.value })} />
                        <button className="small" type="submit" disabled={(phones[p.id] ?? "").replace(/\D/g, "").length < 10}>Guardar</button>
                      </form>
                    ) : p.ask === "check" ? (
                      <span className="insight-actions">
                        <button className="small wa-btn" onClick={() => window.open(waLink(p.phone!, p.text ?? ""), "_blank", "noopener")}>WhatsApp</button>
                        <button className="small" onClick={() => checked(p, "verified")} aria-label={`El teléfono de ${p.name} existe`}><Check className="btn-icon" aria-hidden />Existe</button>
                        <button className="link small" onClick={() => checked(p, "invalid")}>No existe</button>
                      </span>
                    ) : p.text ? (
                      <span className="insight-actions">
                        {p.phone ? <button className="small wa-btn" disabled={PROMO.includes(c.kind) && !p.optIn} onClick={() => send(p)}>WhatsApp</button> : <span className="muted small-note">sin teléfono</span>}
                        <button className="link small" aria-label={`Omitir a ${p.name}`} onClick={() => log(p, "skipped")}>Omitir</button>
                      </span>
                    ) : null}
                  </li>
                ))}
                {c.people.length > SHOW ? (
                  <li><button className="link small" onClick={() => setOpen({ ...open, [c.key]: !open[c.key] })}>{open[c.key] ? "Ver menos" : `Ver las ${c.people.length + c.more}`}</button></li>
                ) : null}
              </ul>
            ) : null}
            {c.href ? <a className="button small" href={c.href}>{c.action}</a> : null}
          </article>
        ))}
      </div>
    </section>
  );
}
