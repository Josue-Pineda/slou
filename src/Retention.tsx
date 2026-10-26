import { useEffect, useState } from "react";
import { api, errorText, pct } from "./api";
import { HBars } from "./Charts";
import { Empty, Loading } from "./ui";

// Month by month: who kept coming, who was new and who stopped; and how many
// First Time clients bought again. Attendance comes from the Fitune import.

interface Month { month: string; partial: boolean; active: number; newClients: number; stayed: number; lost: number; prevActive: number; retention: number | null; firstTime: number; converted: number }
interface Lost { id: string; name: string; phone: string | null; lastVisit: string }
interface Data { months: Month[]; lost: Lost[]; lostMonth: string }

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const label = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const GOAL = 33;

export default function Retention() {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Data>("/admin/stats/retention").then(setD).catch((e) => setError(errorText(e)));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  if (d.months.every((m) => m.active === 0)) return <Empty title="Aún no hay asistencias">Importa las asistencias de Fitune en Seguimiento para ver la retención.</Empty>;
  const closed = d.months.filter((m) => !m.partial);
  const last = closed[closed.length - 1];
  const ftTotal = d.months.reduce((n, m) => n + m.firstTime, 0), ftConv = d.months.reduce((n, m) => n + m.converted, 0);

  return (
    <>
      <div className="kpis">
        <div className="kpi feature"><span className="tag">Retención de {last ? label(last.month) : "—"}</span><strong>{last?.retention ?? "—"}%</strong><span className="muted">{last ? `${last.stayed} de ${last.prevActive} siguieron viniendo` : ""}</span></div>
        <div className="kpi"><span className="tag">Activas en {last ? label(last.month) : "—"}</span><strong>{last?.active ?? 0}</strong><span className="muted">{last ? `${last.newClients} nuevas` : ""}</span></div>
        <div className="kpi"><span className="tag">First Time que volvieron a comprar</span><strong>{pct(ftConv, ftTotal)}%</strong><span className="muted">{ftConv} de {ftTotal} en 6 meses · meta {GOAL}%</span></div>
      </div>

      <section className="panel">
        <h2>Mes a mes</h2>
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr><th>Mes</th><th className="num">Activas</th><th className="num">Nuevas</th><th className="num">Siguieron</th><th className="num">Dejaron de venir</th><th className="num">Retención</th><th className="num">First Time → compraron</th></tr></thead>
            <tbody>
              {d.months.map((m) => (
                <tr key={m.month}>
                  <td>{label(m.month)}{m.partial ? <span className="muted small"> (en curso)</span> : null}</td>
                  <td className="num">{m.active}</td><td className="num">{m.newClients}</td><td className="num">{m.stayed}</td>
                  <td className="num">{m.partial ? <span className="muted">—</span> : m.lost}</td>
                  <td className="num">{m.partial ? <span className="muted">—</span> : m.retention == null ? "—" : `${m.retention}%`}</td>
                  <td className="num">{m.firstTime ? `${m.converted} de ${m.firstTime} (${pct(m.converted, m.firstTime)}%)` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted hint">Retención: de las que vinieron el mes anterior, cuántas vinieron también este mes. El mes en curso todavía no cuenta quién dejó de venir.</p>
      </section>

      <section className="panel">
        <h2>Retención por mes</h2>
        <HBars rows={closed.map((m) => ({ label: label(m.month), value: m.retention ?? 0, note: `${m.stayed}/${m.prevActive}` }))} valueLabel={(v) => `${v}%`} />
      </section>

      <section className="panel">
        <h2>Vinieron en {label(d.lostMonth)} y aún no regresan <span className="muted count">{d.lost.length}</span></h2>
        {d.lost.length === 0 ? <p className="muted">Todas las de {label(d.lostMonth)} ya volvieron este mes.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Clienta</th><th>Teléfono</th><th>Última clase</th></tr></thead>
              <tbody>
                {d.lost.map((c) => (
                  <tr key={c.id}><td>{c.name}</td><td className="mono">{c.phone ?? <span className="muted">Sin teléfono</span>}</td><td>{day(c.lastVisit)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
