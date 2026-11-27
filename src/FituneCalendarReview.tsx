import { useState } from "react";
import type { CalendarReview } from "../worker/fitune-calendar";
import { api, errorText } from "./api";
import { Loading } from "./ui";
import { clock } from "./time";

const SOURCE = {
  timetable: "Titular", coverage: "Cobertura en SLOU", recorded: "Impartió",
  cancelled: "Cancelada en SLOU", extra: "Clase extra",
};
const DIFFERENCE = {
  teacher: "Maestra distinta", regular_teacher: "Titular distinta", name: "Tipo distinto", moved: "Cambio de hora",
  cancelled: "Cancelación registrada", fitune_only: "Solo en Fitune", slou_only: "Solo en SLOU", ambiguous: "Varias fichas en la misma hora",
};
const day = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString("es-MX", {
  weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
});

export function FituneCalendarReview() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<CalendarReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api<{ review: CalendarReview | null }>("/admin/fitune/calendar-review");
      setData(r.review);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  const toggle = () => {
    setOpen(!open);
    if (!open) void load();
  };

  return (
    <div className="fitune-calendar-review">
      <button type="button" className="secondary" aria-expanded={open} aria-controls="fitune-calendar-review-rows" onClick={toggle}>
        Revisar calendario de Fitune
      </button>
      <div id="fitune-calendar-review-rows" hidden={!open}>
        {open && <>
          <p className="muted hint">Solo lectura. SLOU conserva la titular, la cobertura del día y quién impartió la clase.</p>
          {loading ? <Loading /> : error ? <p role="alert">{error}</p> : data ? <>
            <p><strong>{day(data.from)} – {day(data.to)}</strong> · {data.rows.length} horarios por revisar de {data.compared}</p>
            <p className="muted hint">Última lectura {new Date(data.at).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short", timeZone: "America/Mexico_City" })}</p>
            {data.rows.length === 0 ? <p>Los calendarios coinciden en el periodo revisado.</p> :
              <ul className="fitune-calendar-rows" aria-label="Diferencias de calendario">
                {data.rows.map((row) => <li key={row.date + row.time}>
                  <h3>{day(row.date)} · {clock(row.time)}</h3>
                  <p className="muted">{row.differences.map((key) => DIFFERENCE[key]).join(" · ")}</p>
                  <div className="fitune-calendar-sources">
                    <div>
                      <strong>SLOU</strong>
                      {row.local.length === 0 ? <p>Sin clase</p> : row.local.map((local, i) => <p key={i}>
                        {local.name && <>{local.name} · </>}{local.teacher} <span className="muted">({SOURCE[local.source]})</span>
                        {local.regularTeacher && local.regularTeacher !== local.teacher && <><br />Titular {local.regularTeacher}</>}
                      </p>)}
                    </div>
                    <div>
                      <strong>Fitune</strong>
                      {row.fitune.length === 0 ? <p>Sin ficha en la lectura</p> : row.fitune.map((event) => <p key={event.id}>
                        {event.name ?? "Clase"} · {event.teacher ?? "Sin maestra"}{event.cancelled && <> · Cancelada</>}
                        {event.movedFrom && <><br />Antes {day(event.movedFrom.slice(0, 10))} · {clock(event.movedFrom.slice(11))}</>}
                      </p>)}
                    </div>
                  </div>
                </li>)}
              </ul>}
          </> : <p>En la extensión de Fitune, selecciona «Leer calendario para revisión» para traer la primera lectura.</p>}
          {!loading && <button type="button" className="secondary" onClick={load}>Actualizar revisión</button>}
        </>}
      </div>
    </div>
  );
}
