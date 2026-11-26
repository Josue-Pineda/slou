import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, CalendarDays, List, ClipboardCheck, Users } from "lucide-react";
import { api, errorText } from "./api";
import { Loading } from "./ui";
import { Roster } from "./Roster";
import { clock } from "./time";

// The weekly calendar opens attendance first, with a separate booking action.
// Platform colors describe reservations without exposing numbered places.

interface Booking { id: string; userId: string; bed: number | null; via: string; platform?: string | null; status: string; source: string; name: string }
interface AgendaClass { date: string; time: string; name: string; teacher: string; client: string | null; started: boolean; needsTeacher?: number; bookings: Booking[] }
interface Agenda { from: string; to: string; beds: number; today: string; classes: AgendaClass[] }

// Same colors as the iOS agenda (ios/SLOU/StaffModels.swift).
export const PLATFORMS: { via: string; label: string; color: string }[] = [
  { via: "package", label: "Paquete SLOU", color: "#b79e81" },
  { via: "fitpass", label: "Fitpass", color: "#3f6fb5" },
  { via: "totalpass", label: "TotalPass", color: "#2e8b6f" },
  { via: "wellhub", label: "Wellhub", color: "#d2553f" },
  { via: "courtesy", label: "Cortesía", color: "#8c8577" },
];
const COLOR = Object.fromEntries(PLATFORMS.map((p) => [p.via, p.color]));
const LABEL: Record<string, string> = { ...Object.fromEntries(PLATFORMS.map((p) => [p.via, p.label])), classpass: "ClassPass", koltin: "Koltin" };

const shiftDay = (d: string, by: number) => new Date(Date.parse(`${d}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const mondayOf = (d: string) => shiftDay(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const localToday = () => new Date().toLocaleDateString("en-CA");
const hhmm = (t: string) => clock(t);
const weekday = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "");
const dayNum = (d: string) => Number(d.slice(8));
const range = (from: string) => {
  const to = shiftDay(from, 6);
  const f = (d: string, month: boolean) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", month ? { day: "numeric", month: "short" } : { day: "numeric" }).replace(".", "");
  return from.slice(5, 7) === to.slice(5, 7) ? `${f(from, false)} – ${f(to, true)}` : `${f(from, true)} – ${f(to, true)}`;
};

// Beds in order; bookings without a bed fill the free ones so the count reads right.
function bedsOf(k: AgendaClass, beds: number) {
  const seated = k.bookings.filter((b) => b.status !== "waitlist");
  const map: (Booking | null)[] = Array.from({ length: beds }, (_, i) => seated.find((b) => b.bed === i + 1) ?? null);
  for (const b of seated.filter((x) => x.bed == null || x.bed > beds)) {
    const free = map.indexOf(null);
    if (free >= 0) map[free] = b;
  }
  return map;
}

export function WeekCalendar({ onOpenDay }: { onOpenDay: (date: string, time?: string) => void }) {
  const [view, setView] = useState<"week" | "day">("week");
  const [selectedDay, setSelectedDay] = useState(localToday);
  const [from, setFrom] = useState(() => mondayOf(localToday()));
  const [week, setWeek] = useState<Agenda | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ date: string; time: string } | null>(null);
  const [live, setLive] = useState<{ at: string | null; rows?: number; cancelled?: number; result?: { issues?: string[]; issueCount?: number } } | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<Agenda>(`/staff/bookings/agenda?from=${from}&to=${shiftDay(from, 6)}`).then(setWeek).catch((e) => setError(errorText(e)));
  }, [from]);
  useEffect(load, [load]);
  // When the Chrome extension last brought Fitune's bookings (see extension/fitune-sync).
  useEffect(() => { api<{ at: string | null; rows?: number; cancelled?: number; result?: { issues?: string[]; issueCount?: number } }>("/staff/fitune/live").then(setLive).catch(() => setLive(null)); }, [from]);

  const days = Array.from({ length: 7 }, (_, i) => shiftDay(from, i));
  const today = week?.today ?? localToday();
  const shown = week && week.from === from ? week : null;
  const totals = shown ? shown.classes.reduce((t, k) => { const n = bedsOf(k, shown.beds).filter(Boolean).length; return { taken: t.taken + n, seats: t.seats + shown.beds }; }, { taken: 0, seats: 0 }) : null;

  return (
    <section className="week-cal" aria-label="Calendario de la semana">
      <div className="week-head">
        <div className="day-pick">
          <button className="icon-btn" aria-label="Semana anterior" title="Semana anterior" onClick={() => setFrom(shiftDay(from, -7))}><ChevronLeft aria-hidden /></button>
          <strong>{range(from)}</strong>
          <button className="icon-btn" aria-label="Semana siguiente" title="Semana siguiente" onClick={() => setFrom(shiftDay(from, 7))}><ChevronRight aria-hidden /></button>
          {from !== mondayOf(today) ? <button className="link small" onClick={() => setFrom(mondayOf(today))}>Hoy</button> : null}
        </div>
        {totals && totals.seats ? <p className="muted">{totals.taken} de {totals.seats} lugares reservados</p> : null}
        {live?.at ? <p className={minutesAgo(live.at) > 30 ? "error small" : "muted small"}>Última importación de Fitune: {agoText(live.at)}</p> : null}
      </div>
      {live?.at && <details><summary>Revisar importación · {live.result?.issueCount ?? live.result?.issues?.length ?? 0} incidencias</summary><p>{live.rows ?? 0} reservas leídas · {live.cancelled ?? 0} cancelaciones importadas</p><ul>{live.result?.issues?.map((issue, i) => <li key={i}>{issue}</li>)}</ul></details>}
      <div className="calendar-controls">
        <div className="calendar-mode" aria-label="Vista del calendario">
          <button aria-pressed={view === "week"} onClick={() => setView("week")}><CalendarDays aria-hidden />Semana</button>
          <button aria-pressed={view === "day"} onClick={() => setView("day")}><List aria-hidden />Día</button>
        </div>
        {view === "day" ? <div className="calendar-dates" aria-label="Fecha">
          {days.map((d) => <button key={d} aria-pressed={selectedDay === d || (!days.includes(selectedDay) && d === from)} onClick={() => setSelectedDay(d)}><span>{weekday(d)}</span><strong>{dayNum(d)}</strong></button>)}
        </div> : null}
      </div>
      <ul className="platform-legend" aria-label="Plataformas">
        {PLATFORMS.map((p) => <li key={p.via}><i style={{ background: p.color }} />{p.label}</li>)}
        <li><i className="free" />Libre</li>
      </ul>
      {error ? <p className="error">{error}</p> : null}
      {!shown && !error ? <Loading /> : null}

      {shown ? (
        <div className={`week-scroll${view === "day" ? " day-view" : ""}`}>
          <div className="week-grid" style={{ gridTemplateColumns: view === "week" ? "repeat(7, minmax(132px, 1fr))" : "minmax(0, 1fr)" }}>
            {(view === "week" ? days : [days.includes(selectedDay) ? selectedDay : from]).map((d) => {
              const classes = shown.classes.filter((k) => k.date === d);
              return (
                <div key={d} className={d === today ? "week-day is-today" : d < today ? "week-day is-past" : "week-day"}>
                  <button className="week-day-head" onClick={() => onOpenDay(d)} title="Abrir el día para registrar asistencia" aria-label={`${weekday(d)} ${dayNum(d)}: registrar asistencia`}>
                    <span className="tag">{weekday(d)}</span>
                    <strong>{dayNum(d)}</strong>
                  </button>
                  {classes.length === 0 ? <p className="muted week-none">Sin clases</p> : null}
                  {classes.map((k, n) => {
                    const map = bedsOf(k, shown.beds);
                    const taken = map.filter(Boolean).length;
                    const waitlist = k.bookings.filter((b) => b.status === "waitlist").length;
                    const full = taken >= shown.beds;
                    return (
                      <article key={`${k.time}-${n}`} className={`week-class${k.started ? " is-started" : ""}${full ? " is-full" : ""}`}>
                        <button className="week-record" onClick={() => onOpenDay(d, k.time)} aria-label={`Registrar asistentes de las ${hhmm(k.time)}, ${k.teacher}`}>
                          <ClipboardCheck size={16} aria-hidden="true" /> Registrar
                        </button>
                        <span className="week-class-top">
                          <strong>{hhmm(k.time)}</strong>
                          <span className={full ? "week-count full" : "week-count"}>{taken}/{shown.beds}</span>
                        </span>
                        <strong className="week-class-name">{k.name}</strong>
                        <span className="week-teacher">{k.teacher}{k.client ? ` · ${k.client}` : ""}</span>
                        <span className="week-beds" aria-hidden>
                          {map.map((b, i) => (
                            <i key={i} className={b ? (b.status === "attended" ? "in" : b.status === "no_show" ? "no" : "") : "free"}
                              style={b ? { background: COLOR[b.via] ?? COLOR.package } : undefined}
                              title={b ? `Lugar reservado: ${b.name || "Clienta"} · ${LABEL[b.platform ?? ""] ?? LABEL[b.via] ?? b.via}` : "Lugar disponible"} />
                          ))}
                        </span>
                        <span className={`week-availability${full ? " full" : ""}`}>{k.needsTeacher ? "Falta asignar cobertura" : full ? "Completa" : `${shown.beds - taken} ${(shown.beds - taken) === 1 ? "lugar disponible" : "lugares disponibles"}`}</span>
                        {waitlist ? <span className="week-wait">{waitlist} en espera</span> : null}
                        <button className="week-reservations" onClick={() => setOpen({ date: d, time: k.time })} aria-label={`Ver ${taken} reservas de las ${hhmm(k.time)}`}><Users size={14} aria-hidden="true" /> Reservas</button>
                      </article>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {open ? <Roster date={open.date} time={open.time} onClose={() => setOpen(null)} onChange={load} /> : null}
    </section>
  );
}

const minutesAgo = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
function agoText(iso: string) {
  const m = minutesAgo(iso);
  return m < 1 ? "al día" : m < 60 ? `hace ${m} min` : m < 48 * 60 ? `hace ${Math.round(m / 60)} h` : "sin datos recientes";
}
