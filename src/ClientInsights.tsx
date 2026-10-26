import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "./api";
import { useRefreshOnReturn, useToast } from "./ui";

// "Clientas" on the home screen: who to welcome, celebrate or invite today.
// A suggested WhatsApp opens with the text ready; once sent (or skipped) she
// leaves that card until the next period, with "Deshacer".

type Kind = "welcome" | "celebrate" | "vip" | "opportunity" | "care" | "info";
interface Person { id: string; name: string; phone: string | null; note: string; text?: string; triggerKey?: string; optIn: boolean }
interface Card { key: string; kind: Kind; icon: string; title: string; subtitle: string; people: Person[]; more: number; href?: string; action?: string }

const waLink = (phone: string, text: string) => `https://wa.me/52${phone}?text=${encodeURIComponent(text)}`;
const PROMO: Kind[] = ["opportunity", "care"];
const SHOW = 5;

export default function ClientInsights() {
  const toast = useToast();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const load = useCallback(() => { api<{ cards: Card[] }>("/staff/insights").then((d) => setCards(d.cards)).catch(() => setCards([])); }, []);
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

  if (!cards?.length) return null;
  return (
    <section aria-label="Clientas">
      <h2 className="tag section-title">Clientas</h2>
      <div className="insights">
        {cards.map((c) => (
          <article key={c.key} className={`insight ${c.kind}`}>
            <header>
              <span className="insight-icon" aria-hidden="true">{c.icon}</span>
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
                    {p.text ? (
                      <span className="insight-actions">
                        {p.phone ? <button className="small wa-btn" onClick={() => send(p)}>WhatsApp</button> : <span className="muted small-note">sin teléfono</span>}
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
