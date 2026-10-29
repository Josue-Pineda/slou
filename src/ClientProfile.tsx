import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { api, dateOf, errorText, mxn, PAYMENT_LABEL } from "./api";
import { Loading } from "./ui";
import { clock } from "./time";

interface Pack { id: string; name: string; credits: number | null; used: number; left: number | null; purchasedOn: string | null; expiresOn: string | null; state: "active" | "used" | "expired" }
interface Visit { date: string; time: string | null; className: string | null; status: string; platform?: string | null; packageName: string | null }
const PLATFORM: Record<string, string> = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", courtesy: "Cortesía", classpass: "ClassPass", koltin: "Koltin" };
interface Totals { attended: number; last30: number; noShow: number; cancelled: number; firstClass: string | null; lastClass: string | null; nextBooking: string | null; spentCents: number; sales: number }
interface SaleRow { id: string; createdAt: string; totalCents: number; method: keyof typeof PAYMENT_LABEL; items: string }
interface Message { createdAt: string; triggerKey: string | null; status: string; body: string; staffName: string | null }
export interface Profile { packages: Pack[]; visits: Visit[]; totals: Totals; sales: SaleRow[]; messages: Message[]; bookings?: { id: string; date: string; time: string; bed: number | null; status: string }[]; waiverAt?: string | null; healthNotes?: string | null }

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

  return (
    <div className="profile">
      <dl className="facts">
        <div><dt>Paquete vigente</dt><dd>{current ? `${current.name} · ${left(current)}` : <span className="muted">Ninguno</span>}</dd></div>
        <div><dt>Vence</dt><dd>{current?.expiresOn ? day(current.expiresOn) : "—"}</dd></div>
        <div><dt>Clases tomadas</dt><dd>{t.attended} <span className="muted">· {t.last30} en 30 días</span></dd></div>
        <div><dt>Próxima reserva</dt><dd>{t.nextBooking ? `${day(t.nextBooking)} ${t.nextBooking.slice(11)}` : "—"}</dd></div>
        <div><dt>Primera / última clase</dt><dd>{day(t.firstClass)} / {day(t.lastClass)}</dd></div>
        <div><dt>No llegó / canceló</dt><dd>{t.noShow} / {t.cancelled}</dd></div>
        <div><dt>Compras en Front Desk</dt><dd>{mxn(t.spentCents)} <span className="muted">· {t.sales} {t.sales === 1 ? "venta" : "ventas"}</span></dd></div>
      </dl>

      {data.healthNotes ? <p className="roster-health"><TriangleAlert className="inline-icon" aria-hidden /> Salud: {data.healthNotes}</p> : null}
      {!data.waiverAt ? <p className="muted small">Todavía no firma el deslinde (se le pide en su primera reserva desde la app).</p> : null}
      {data.bookings?.length ? (
        <>
          <h3 className="tag">Próximas reservas</h3>
          <ul className="changes">{data.bookings.map((b) => <li key={b.id}>{day(b.date)} · {clock(b.time)} · {b.status === "waitlist" ? "lista de espera" : `cama ${b.bed}`}</li>)}</ul>
        </>
      ) : null}

      <h3 className="tag">Paquetes</h3>
      {packages.length === 0 ? <p className="muted">No tiene paquetes registrados.</p> : (
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr><th>Paquete</th><th>Compra</th><th>Vence</th><th className="num">Le quedan</th><th>Estado</th></tr></thead>
            <tbody>
              {packages.map((p) => (
                <tr key={p.id}><td>{p.name}</td><td>{day(p.purchasedOn)}</td><td>{day(p.expiresOn)}</td><td className="num">{left(p)}</td><td>{p.state === "active" ? <strong>{STATE[p.state]}</strong> : <span className="muted">{STATE[p.state]}</span>}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="tag">{data.visits.length >= 30 ? "Últimas 30 clases" : "Clases"}</h3>
      {data.visits.length === 0 ? <p className="muted">No tiene clases registradas.</p> : (
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr><th>Fecha</th><th>Clase</th><th>Con</th><th>Estado</th></tr></thead>
            <tbody>
              {data.visits.map((v, i) => (
                <tr key={i}><td>{day(v.date)}{v.time ? ` · ${clock(v.time)}` : ""}</td><td>{v.className ?? "—"}</td><td>{v.packageName ?? (v.platform ? PLATFORM[v.platform] ?? v.platform : <span className="muted">Sin paquete</span>)}</td><td>{STATUS[v.status] ?? v.status}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="tag">Compras en Front Desk</h3>
      {data.sales.length === 0 ? <p className="muted">No ha comprado en Front Desk.</p> : (
        <ul className="changes">
          {data.sales.map((s) => (
            <li key={s.id}><span className="muted">{dateOf(s.createdAt)} · {PAYMENT_LABEL[s.method] ?? s.method}</span> {s.items} · <strong>{mxn(s.totalCents)}</strong></li>
          ))}
        </ul>
      )}

      <h3 className="tag">Mensajes</h3>
      {data.messages.length === 0 ? <p className="muted">No se le ha enviado ningún mensaje.</p> : (
        <ul className="changes">
          {data.messages.map((m, i) => (
            <li key={i}><span className="muted">{dateOf(m.createdAt)} · {MSG[m.status] ?? m.status}{m.staffName ? ` · ${m.staffName}` : ""}</span> {m.body.length > 120 ? `${m.body.slice(0, 120)}…` : m.body}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
