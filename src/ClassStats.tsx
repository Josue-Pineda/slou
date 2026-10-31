import { useEffect, useState } from "react";
import { api, errorText } from "./api";
import { HBars } from "./Charts";
import { FirstTimeChart } from "./Retention";
import { Empty, Loading } from "./ui";
import { clock, plural } from "./time";

// Attendance statistics: which classes fill up and which don't, by teacher,
// hour, weekday and timetable slot. Cancelled classes and classes without a
// head count are left out of the averages.

interface Agg { label: string; classes: number; people: number; avg: number }
interface One { date: string; time: string | null; teacher: string; people: number; client: string | null }
interface Stats {
  beds: number;
  summary: { classes: number; people: number | null; cancelled: number | null; empty: number | null; avg: number | null };
  byTeacher: Agg[]; byHour: Agg[]; byWeekday: (Omit<Agg, "label"> & { wd: number })[]; byGroup: Agg[];
  visitsByWeekday: { wd: number; visits: number }[];
  bySlot: (Omit<Agg, "label"> & { wd: number; time: string; teachers: string })[];
  best: One[]; worst: One[];
}

const WD = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const when = (c: One) => `${new Date(`${c.date}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" })}${c.time ? ` · ${clock(c.time)}` : ""}`;
const fill = (avg: number, beds: number) => `${Math.round((avg / beds) * 100)}% lleno`;

export default function ClassStats({ days }: { days: number }) {
  const [s, setS] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api<Stats>(`/admin/stats/classes?days=${days}`).then(setS).catch((e) => setError(errorText(e)));
  }, [days]);

  if (error) return <p className="error">{error}</p>;
  if (!s) return <Loading />;
  const k = s.summary;
  if (!k.classes) return <><Empty title="Aún no hay clases en este periodo">Las gráficas se llenan en cuanto se registre la asistencia en Clases.</Empty><FirstTimeChart /></>;
  const bars = (rows: Agg[]) => rows.map((r) => ({ label: r.label, value: r.avg, note: plural(r.classes, "clase", "clases") }));
  const avg = (v: number) => v.toFixed(1);
  const per = (v: number) => `${v.toFixed(1)} de ${s.beds}`;
  const top = s.bySlot.slice(0, 5);
  const bottom = s.bySlot.length > 5 ? s.bySlot.slice(-5).reverse() : [];

  return (
    <>
      <div className="kpis">
        <div className="kpi feature"><span className="tag">Promedio por clase</span><strong>{(k.avg ?? 0).toFixed(1)}</strong><span className="muted">de {s.beds} lugares · {fill(k.avg ?? 0, s.beds)}</span></div>
        <div className="kpi"><span className="tag">Clases</span><strong>{k.classes}</strong><span className="muted">{k.people ?? 0} asistencias</span></div>
        <div className="kpi"><span className="tag">Canceladas</span><strong>{k.cancelled ?? 0}</strong><span className="muted">{k.empty ?? 0} sin nadie</span></div>
      </div>

      <div className="chart-grid wide">
        <section className="panel chart-panel">
          <h2>Por maestra</h2>
          <p className="muted small-note">Personas por clase en promedio (de {s.beds} lugares) · cuántas clases dio.</p>
          <HBars rows={bars(s.byTeacher)} valueLabel={avg} />
        </section>
        <section className="panel chart-panel">
          <h2>Por día de la semana</h2>
          <p className="muted small-note">Visitas de todas las plataformas · promedio por clase registrada.</p>
          {/* All seven days, even with nothing yet: a missing Sunday read as a bug. */}
          <HBars rows={WD.slice(1).map((label, i) => {
            const k = s.byWeekday.find((r) => r.wd === i + 1);
            const visits = s.visitsByWeekday.find((r) => r.wd === i + 1)?.visits ?? 0;
            return { label, value: visits, note: k ? `${avg(k.avg)} por clase` : "sin clases registradas" };
          })} valueLabel={(v) => `${v} ${v === 1 ? "visita" : "visitas"}`} />
        </section>
        <section className="panel chart-panel">
          <h2>Por horario</h2>
          <HBars rows={bars(s.byHour.map((r) => ({ ...r, label: clock(r.label) })))} valueLabel={avg} />
        </section>
        {s.byGroup.length > 1 ? (
          <section className="panel chart-panel">
            <h2>Estudio y clientes</h2>
            <HBars rows={bars(s.byGroup)} valueLabel={avg} />
          </section>
        ) : null}
      </div>

      <FirstTimeChart />

      <div className="chart-grid wide">
        <section className="panel">
          <h2>Horarios más llenos</h2>
          <ol className="rank">{top.map((r) => <li key={`${r.wd}${r.time}`}><strong>{WD[r.wd]} {clock(r.time)}</strong> · {per(r.avg)} <span className="muted">· {plural(r.classes, "clase", "clases")} · {r.teachers}</span></li>)}</ol>
        </section>
        {bottom.length ? (
          <section className="panel">
            <h2>Horarios más vacíos</h2>
            <ol className="rank">{bottom.map((r) => <li key={`${r.wd}${r.time}`}><strong>{WD[r.wd]} {clock(r.time)}</strong> · {per(r.avg)} <span className="muted">· {plural(r.classes, "clase", "clases")} · {r.teachers}</span></li>)}</ol>
          </section>
        ) : null}
        <section className="panel">
          <h2>Clases con más asistencia</h2>
          <ol className="rank">{s.best.map((c, i) => <li key={i}><strong>{plural(c.people, "persona", "personas")}</strong> · {when(c)} <span className="muted">· {c.teacher}{c.client ? ` · ${c.client}` : ""}</span></li>)}</ol>
        </section>
        <section className="panel">
          <h2>Clases con menos asistencia</h2>
          <ol className="rank">{s.worst.map((c, i) => <li key={i}><strong>{c.people} {c.people === 1 ? "persona" : "personas"}</strong> · {when(c)} <span className="muted">· {c.teacher}{c.client ? ` · ${c.client}` : ""}</span></li>)}</ol>
        </section>
      </div>
    </>
  );
}
