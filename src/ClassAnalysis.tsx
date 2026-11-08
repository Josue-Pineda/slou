import { useEffect, useState } from "react";
import { api, errorText } from "./api";
import { Empty, Loading } from "./ui";
import { clock, plural } from "./time";

// Occupancy (booked places vs capacity) and attendance (who actually came) per
// class. Every rule and figure comes from /admin/stats/reservations; this view
// only lays them out.

interface Row {
  label: string; key: string | number; classes: number;
  reservations: number; avgReservations: number; occupancy: number | null;
  attended: number; avgAttended: number; attendance: number | null; attendedOccupancy: number | null;
  noShow: number; pending: number; cancelled: number; cancelRate: number | null;
  counted: number | null; countedClasses: number; avgCounted: number | null;
}
interface PlatformRow { label: string; reservations: number; attended: number; noShow: number; pending: number; cancelled: number; attendance: number | null }
interface OneClass { date: string; time: string; teacher: string; type: string; reservations: number; attended: number; noShow: number; pending: number; cancelled: number; counted: number | null; occupancy: number | null }
interface Data {
  from: string; to: string; since: string; beds: number; limited: boolean;
  summary: Row & { cancelledClasses: number; privateClasses: number; unscheduled: number };
  byWeek: Row[]; byWeekday: Row[]; byHour: Row[]; byTeacher: Row[]; byType: Row[]; byPlatform: PlatformRow[]; classes: OneClass[];
}

type View = "byWeek" | "byWeekday" | "byHour" | "byTeacher" | "byType";
const VIEWS: [View, string][] = [["byWeek", "Semana"], ["byWeekday", "Día"], ["byHour", "Horario"], ["byTeacher", "Maestra"], ["byType", "Tipo de clase"]];

const day = (d: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", opts);
const p = (v: number | null) => (v == null ? "—" : `${Math.round(v)} %`);
const labelOf = (view: View, r: Row) => (view === "byWeek" ? `Semana del ${day(String(r.key))}` : view === "byHour" ? clock(r.label) : r.label);

export default function ClassAnalysis({ days }: { days: number }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("byWeekday");

  useEffect(() => {
    setError(null);
    api<Data>(`/admin/stats/reservations?days=${days}`).then(setD).catch((e) => setError(errorText(e)));
  }, [days]);

  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  const s = d.summary;
  if (!s.classes) return <Empty title="Aún no hay clases con reservas en este periodo">Se llenan con las reservas de SLOU y de Fitune.</Empty>;
  const rows = d[view];

  return (
    <>
      <p className="muted small-note">
        Clases del {day(d.from)} al {day(d.to)} que ya empezaron{d.limited ? ` (las reservas completas, con cancelaciones y faltas, existen desde el ${day(d.since)})` : ""}.
        Cupo de {d.beds} lugares por clase. Reservas de SLOU y de Fitune, con plataformas y cortesías; no cuentan la lista de espera, las clases canceladas ni las privadas de clientes.
      </p>
      <div className="kpis">
        <div className="kpi feature"><span className="tag">Ocupación</span><strong>{p(s.occupancy)}</strong><span className="muted">{s.avgReservations.toFixed(1)} reservas por clase de {d.beds}</span></div>
        <div className="kpi feature"><span className="tag">Asistencia</span><strong>{p(s.attendance)}</strong><span className="muted">{s.avgAttended.toFixed(1)} llegaron por clase · {p(s.attendedOccupancy)} del cupo</span></div>
        <div className="kpi"><span className="tag">No llegaron</span><strong>{s.noShow}</strong><span className="muted">de {s.reservations} reservas{s.pending ? ` · ${s.pending} sin marcar` : ""}</span></div>
        <div className="kpi"><span className="tag">Cancelaciones</span><strong>{s.cancelled}</strong><span className="muted">{p(s.cancelRate)} de lo reservado · {plural(s.classes, "clase", "clases")}{s.cancelledClasses ? `, ${s.cancelledClasses} canceladas aparte` : ""}</span></div>
      </div>

      <section className="panel chart-panel">
        <div className="chart-head">
          <h2>Reservar contra asistir</h2>
          <div className="seg compact" role="radiogroup" aria-label="Agrupar por">
            {VIEWS.map(([v, label]) => (
              <button key={v} role="radio" aria-checked={view === v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{label}</button>
            ))}
          </div>
        </div>
        <p className="muted small-note"><span className="pair-key booked" /> Ocupación por reservas · <span className="pair-key came" /> Ocupación por quienes llegaron (del cupo de {d.beds}).</p>
        <ul className="hbars pairs">
          {rows.map((r) => (
            <li key={String(r.key)}>
              <span className="hbar-label">{labelOf(view, r)}<span className="muted"> · {plural(r.classes, "clase", "clases")}</span></span>
              <span className="pair-tracks">
                <span className="hbar-track"><span className="hbar-fill" style={{ width: `${Math.min(100, r.occupancy ?? 0)}%` }} /></span>
                <span className="hbar-track"><span className="hbar-fill came" style={{ width: `${Math.min(100, r.attendedOccupancy ?? 0)}%` }} /></span>
              </span>
              <span className="hbar-value">{p(r.occupancy)} · {p(r.attendedOccupancy)}<span className="muted"> · asistencia {p(r.attendance)}</span></span>
            </li>
          ))}
        </ul>
        <div className="table-wrap">
          <table className="data static">
            <thead><tr><th>{VIEWS.find(([v]) => v === view)?.[1]}</th><th>Clases</th><th>Reservas</th><th>Ocupación</th><th>Llegaron</th><th>Asistencia</th><th>No llegaron</th><th>Sin marcar</th><th>Canceladas</th><th>Conteo en Clases</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={String(r.key)}>
                  <td>{labelOf(view, r)}</td><td>{r.classes}</td>
                  <td>{r.reservations} <span className="muted">({r.avgReservations.toFixed(1)} por clase)</span></td><td>{p(r.occupancy)}</td>
                  <td>{r.attended} <span className="muted">({r.avgAttended.toFixed(1)})</span></td><td>{p(r.attendance)}</td>
                  <td>{r.noShow}</td><td>{r.pending}</td><td>{r.cancelled} <span className="muted">({p(r.cancelRate)})</span></td>
                  <td>{r.avgCounted == null ? "—" : `${r.avgCounted.toFixed(1)} por clase`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small-note">Asistencia = llegaron ÷ (llegaron + no llegaron). «Sin marcar» son reservas pasadas sin resultado y no entran al porcentaje. «Conteo en Clases» es la cantidad capturada al registrar la clase; es otro registro y no se mezcla.</p>
      </section>

      <div className="chart-grid wide">
        <section className="panel">
          <h2>Por plataforma</h2>
          <div className="table-wrap">
            <table className="data static narrow">
              <thead><tr><th>Cómo reservó</th><th>Reservas</th><th>Llegaron</th><th>Asistencia</th><th>No llegaron</th><th>Canceladas</th></tr></thead>
              <tbody>{d.byPlatform.map((r) => <tr key={r.label}><td>{r.label}</td><td>{r.reservations}</td><td>{r.attended}</td><td>{p(r.attendance)}</td><td>{r.noShow}</td><td>{r.cancelled}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
        <section className="panel">
          <h2>Clases recientes</h2>
          <ol className="rank">
            {d.classes.slice(0, 12).map((c) => (
              <li key={`${c.date}${c.time}`}>
                <strong>{day(c.date, { weekday: "short", day: "numeric", month: "short" })} · {clock(c.time)}</strong> · {c.reservations} de {d.beds} reservadas, {c.attended} llegaron
                <span className="muted"> · {c.teacher}{c.noShow ? ` · ${c.noShow} no llegaron` : ""}{c.cancelled ? ` · ${c.cancelled} cancelaron` : ""}{c.counted != null ? ` · conteo ${c.counted}` : ""}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
