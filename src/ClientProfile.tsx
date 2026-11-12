import { useEffect, useState } from "react";
import { BadgePercent, CalendarClock, CalendarDays, MessageSquare, Package, PenLine, ShoppingBag, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { api, dateOf, errorText, mxn, PAYMENT_LABEL } from "./api";
import { Loading } from "./ui";
import { clock } from "./time";

interface Pack { id: string; name: string; credits: number | null; used: number; left: number | null; purchasedOn: string | null; expiresOn: string | null; state: "active" | "used" | "expired" }
interface Visit { date: string; time: string | null; className: string | null; status: string; platform?: string | null; packageName: string | null }
const PLATFORM: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", courtesy: "Cortesía", classpass: "ClassPass", koltin: "Koltin" };
interface Totals { attended: number; last30: number; noShow: number; cancelled: number; firstClass: string | null; lastClass: string | null; nextBooking: string | null; spentCents: number; sales: number }
interface SaleRow { id: string; createdAt: string; totalCents: number; method: keyof typeof PAYMENT_LABEL; items: string }
interface Message { createdAt: string; triggerKey: string | null; status: string; body: string; staffName: string | null }
export interface Profile { platformCap?: { platform: string; visits: number; cap: number }[]; packages: Pack[]; visits: Visit[]; totals: Totals; sales: SaleRow[]; messages: Message[]; bookings?: { id: string; date: string; time: string; bed: number | null; status: string }[]; waiverAt?: string | null; healthNotes?: string | null }

const STATUS: Record<string, string> = { attended: "Asistió", booked: "Reservada", cancelled: "Canceló", no_show: "No llegó" };
const STATE: Record<Pack["state"], string> = { active: "Vigente", used: "Sin clases", expired: "Vencido" };
const MSG: Record<string, string> = { sent: "Enviado", skipped: "Omitido", queued: "En cola", delivered: "Entregado", read: "Leído", failed: "Falló" };
// Dates in the visits are plain YYYY-MM-DD: read them as local days, not UTC midnight.
const day = (d: string | null) => (d ? dateOf(`${d.slice(0, 10)}T12:00:00`) : "—");
const left = (p: Pack) => (p.credits == null ? "Ilimitado" : `${p.left} de ${p.credits}`);

// Everything about one client in one place: packages, classes, purchases, messages.
export function ClientProfile({ id }: { id: string }) {
  const [data, setData] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Profile>(`/staff/customers/${id}/profile`).then(setData).catch((e) => setError(errorText(e)));
  }, [id]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading text="Cargando su ficha…" />;
  const { totals: t, packages } = data;
  const current = packages.find((p) => p.state === "active");

  const upcoming = data.bookings ?? [];

  return (
    <div className="profile">
      <div className="profile-hero">
        <div className={current ? "pack-tile" : "pack-tile none"}>
          <span className="tag">Paquete vigente</span>
          {current ? (
            <>
              <strong>{current.name}</strong>
              <span>{current.credits == null ? "Clases ilimitadas" : `Le quedan ${current.left} de ${current.credits} clases`}{current.expiresOn ? ` · vence ${day(current.expiresOn)}` : ""}</span>
              {current.credits ? <span className="pack-meter" aria-hidden><span style={{ width: `${Math.max(0, Math.min(100, ((current.left ?? 0) / current.credits) * 100))}%` }} /></span> : null}
            </>
          ) : <strong>Sin paquete vigente</strong>}
        </div>
        <div className="profile-stats">
          <Stat tone="ok" label="Clases tomadas" value={String(t.attended)} note={`${t.last30} en 30 días`} />
          <Stat tone="warm" label="Próxima reserva" value={t.nextBooking ? day(t.nextBooking) : "—"} note={t.nextBooking ? clock(t.nextBooking.slice(11)) : "Sin reservas"} />
          <Stat tone="care" label="No llegó · canceló" value={`${t.noShow} · ${t.cancelled}`} />
          <Stat tone="gold" label="Compras" value={mxn(t.spentCents)} note={`${t.sales} ${t.sales === 1 ? "venta" : "ventas"}`} />
        </div>
      </div>

      {data.healthNotes ? <p className="profile-alert"><TriangleAlert className="inline-icon" aria-hidden /> <span><strong>Salud:</strong> {data.healthNotes}</span></p> : null}
      {(data.platformCap ?? []).map((p) => (
        <p key={p.platform} className="profile-note"><BadgePercent className="inline-icon" aria-hidden /> <span><strong>Usó sus {p.cap} visitas pagadas de {p.platform} este mes</strong> (lleva {p.visits}). Las siguientes no se pagan: ofrécele un paquete del estudio.</span></p>
      ))}
      {!data.waiverAt ? <p className="profile-note"><PenLine className="inline-icon" aria-hidden /> Todavía no firma el deslinde (se le pide en su primera reserva desde la app).</p> : null}

      {upcoming.length ? (
        <Section icon={CalendarClock} title="Próximas reservas" count={upcoming.length}>
          <ul className="profile-list">{upcoming.map((b) => <li key={b.id}><span>{day(b.date)} · {clock(b.time)}</span><span className="muted">{b.status === "waitlist" ? "Lista de espera" : "Lugar reservado"}</span></li>)}</ul>
        </Section>
      ) : null}

      <Section icon={Package} title="Paquetes" count={packages.length}>
        {packages.length === 0 ? <p className="muted">No tiene paquetes registrados.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Paquete</th><th>Compra</th><th>Vence</th><th className="num">Le quedan</th><th>Estado</th></tr></thead>
              <tbody>
                {packages.map((p) => (
                  <tr key={p.id} className={p.state === "active" ? "is-current" : ""}><td>{p.name}</td><td>{day(p.purchasedOn)}</td><td>{day(p.expiresOn)}</td><td className="num">{left(p)}</td><td><span className={`state ${p.state}`}>{STATE[p.state]}</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section icon={CalendarDays} title={data.visits.length >= 30 ? "Últimas 30 clases" : "Clases"} count={data.visits.length}
        meta={t.firstClass ? `Primera ${day(t.firstClass)} · última ${day(t.lastClass)}` : undefined}>
        {data.visits.length === 0 ? <p className="muted">No tiene clases registradas.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Fecha</th><th>Clase</th><th>Con</th><th>Estado</th></tr></thead>
              <tbody>
                {data.visits.map((v, i) => (
                  <tr key={i}><td>{day(v.date)}{v.time ? ` · ${clock(v.time)}` : ""}</td><td>{v.className ?? "—"}</td><td>{v.packageName ?? (v.platform ? PLATFORM[v.platform] ?? v.platform : "Sin paquete")}</td><td><span className={`state ${v.status}`}>{STATUS[v.status] ?? v.status}</span></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section icon={ShoppingBag} title="Compras en Front Desk" count={data.sales.length}>
        {data.sales.length === 0 ? <p className="muted">No ha comprado en Front Desk.</p> : (
          <ul className="profile-list">
            {data.sales.map((s) => (
              <li key={s.id}><span><span className="muted">{dateOf(s.createdAt)} · {PAYMENT_LABEL[s.method] ?? s.method}</span><span className="block">{s.items}</span></span><strong>{mxn(s.totalCents)}</strong></li>
            ))}
          </ul>
        )}
      </Section>

      <Section icon={MessageSquare} title="Mensajes" count={data.messages.length}>
        {data.messages.length === 0 ? <p className="muted">No se le ha enviado ningún mensaje.</p> : (
          <ul className="profile-list">
            {data.messages.map((m, i) => (
              <li key={i}><span><span className="muted">{dateOf(m.createdAt)} · {MSG[m.status] ?? m.status}{m.staffName ? ` · ${m.staffName}` : ""}</span><span className="block">{m.body.length > 120 ? `${m.body.slice(0, 120)}…` : m.body}</span></span></li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// One figure of the card's summary, tinted so the four read apart at a glance.
function Stat({ tone, label, value, note }: { tone: "ok" | "warm" | "care" | "gold"; label: string; value: string; note?: string }) {
  return (
    <div className={`profile-stat ${tone}`}>
      <span className="tag">{label}</span>
      <strong>{value}</strong>
      {note ? <span className="muted">{note}</span> : null}
    </div>
  );
}

// A block of the card: a strong title with its icon and count, quieter content below.
export function Section({ icon: Icon, title, count, meta, children }: { icon: LucideIcon; title: string; count?: number; meta?: string; children: ReactNode }) {
  return (
    <section className="profile-section">
      <h3><span className="section-icon" aria-hidden><Icon /></span>{title}{count ? <span className="count">{count}</span> : null}{meta ? <span className="muted meta">{meta}</span> : null}</h3>
      {children}
    </section>
  );
}
