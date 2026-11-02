import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, Check, PauseCircle, RefreshCw } from "lucide-react";
import { Logo } from "./Logo";
import { api, errorText, type User } from "./api";
import { Empty, Loading } from "./ui";

type Booking = { id: string; name: string; via: string; platform: string | null; source: string; status: string };
type Class = { time: string; name: string; opensAt: string; available: boolean; bookings: Booking[] };
type Day = { date: string; serverNow: string; teacher: string; fituneUpdatedAt: string | null; classes: Class[] };
const platforms: Record<string, string> = { package: "Paquete SLOU", courtesy: "Cortesía", fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", classpass: "ClassPass", koltin: "Koltin" };
const clock = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { timeZone: "America/Mexico_City", hour: "2-digit", minute: "2-digit", hour12: false });

export default function Teacher({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const alive = useRef(true);
  const load = useCallback(async () => {
    const request = ++generation.current;
    setRefreshing(true);
    try {
      const result = await api<Day>("/teacher/day");
      if (alive.current && request === generation.current && !document.hidden) { setDay(result); setError(""); }
    } catch (e) {
      if (alive.current && request === generation.current) { setDay(null); setError(errorText(e)); }
    } finally { if (alive.current && request === generation.current) setRefreshing(false); }
  }, []);
  useEffect(() => {
    alive.current = true;
    if (!document.hidden) void load();
    const interval = window.setInterval(() => { if (!document.hidden) void load(); }, 15_000);
    const visible = () => {
      ++generation.current;
      setDay(null);
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", visible);
    return () => { alive.current = false; ++generation.current; clearInterval(interval); document.removeEventListener("visibilitychange", visible); window.removeEventListener("online", visible); };
  }, [load]);
  // Recheck at the server's next opening or studio midnight, without trusting the local clock.
  useEffect(() => {
    if (!day) return;
    const server = Date.parse(day.serverNow);
    const midnight = Date.parse(`${day.date}T00:00:00-06:00`) + 86_400_000;
    const next = Math.min(midnight, ...day.classes.filter((k) => !k.available).map((k) => Date.parse(k.opensAt)));
    const timer = window.setTimeout(() => { setDay(null); void load(); }, Math.max(1, next - server));
    return () => clearTimeout(timer);
  }, [day, load]);
  const mark = async (booking: Booking, action: "checkin" | "noshow") => {
    setBusy(booking.id); setError("");
    // Ignore any poll started before this mutation.
    ++generation.current;
    let failure = "";
    try { await api(`/teacher/bookings/${encodeURIComponent(booking.id)}/${action}`, { method: "POST" }); }
    catch (e) { failure = errorText(e); }
    finally { await load(); if (failure) setError(failure); setBusy(null); }
  };
  return <main className="work teacher-page">
    <header className="teacher-header"><Logo name="SLOU" small /><div><span>{user.email}</span><button className="link" onClick={onLogout}>Cerrar sesión</button></div></header>
    <div className="page-head"><div><p className="tag">Maestras y maestros</p><h1>{day?.teacher ?? "Mis clases de hoy"}</h1>
      {day && <p className="muted">{new Date(`${day.date}T12:00:00-06:00`).toLocaleDateString("es-MX", { timeZone: "America/Mexico_City", weekday: "long", day: "numeric", month: "long" })} · Hora de CDMX</p>}</div>
      <button className="ghost" onClick={() => void load()} disabled={refreshing}><RefreshCw size={18} aria-hidden /> {refreshing ? "Actualizando…" : "Actualizar"}</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    {!day ? !error && <Loading /> : <>
      <p className="muted teacher-sync">Actualización automática cada 15 segundos. {day.fituneUpdatedAt ? `Última sincronización recibida de Fitune: ${new Date(day.fituneUpdatedAt).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}.` : "Aún no hay una sincronización de Fitune registrada."} Las nuevas reservas aparecen cuando SLOU las recibe.</p>
      {day.classes.length === 0 ? <section className="panel"><Empty title="Hoy no tienes clases asignadas">Tu horario aparecerá aquí cuando tengas clases.</Empty></section> : <>
        {!day.classes.some((k) => k.available) && <section className="panel teacher-pause" role="status"><PauseCircle size={36} aria-hidden /><h2>Tu lista está en pausa</h2><p className="muted">Se habilitará automáticamente 15 minutos antes de tu próxima clase. Mientras tanto, puedes consultar tus horarios.</p></section>}
        <div className="teacher-classes">{day.classes.map((k) => <section className="panel" key={k.time}>
          <div className="teacher-class-head"><CalendarDays size={24} aria-hidden /><div><h2>{k.time} · {k.name}</h2><p className="muted">{k.available ? `${k.bookings.filter((b) => b.status === "attended").length} presentes · ${k.bookings.filter((b) => b.status !== "waitlist").length} reservas` : `Lista disponible desde las ${clock(k.opensAt)}`}</p></div></div>
          {!k.available ? <p className="muted">Los nombres de tus alumnos aparecerán al habilitarse la lista.</p> : k.bookings.length === 0 ? <Empty title="Sin reservas por ahora">La lista se actualizará automáticamente si llegan reservas.</Empty> : <ul className="teacher-roster">{k.bookings.map((b) => <li key={b.id}>
            <div className="teacher-student"><strong>{b.name || "Alumno sin nombre"}</strong><p className="muted">{platforms[b.platform ?? b.via] ?? b.platform ?? b.via} · {b.source === "fitune" ? "Reserva de Fitune" : "Reserva interna"}</p><span className="tag">{b.status === "attended" ? "Presente" : b.status === "no_show" ? "No asistió" : b.status === "waitlist" ? "Lista de espera" : "Por llegar"}</span></div>
            {b.status !== "waitlist" && <div className="teacher-actions"><button className={b.status === "attended" ? "ghost" : "primary"} disabled={!!busy || b.status === "attended"} onClick={() => void mark(b, "checkin")} aria-label={`Marcar presente a ${b.name}`}><Check size={18} aria-hidden />{busy === b.id ? "Guardando…" : b.status === "attended" ? "Presente" : "Llegó"}</button><button className="link" disabled={!!busy || b.status === "no_show"} onClick={() => void mark(b, "noshow")} aria-label={`Marcar que no asistió ${b.name}`}>No asistió</button></div>}
          </li>)}</ul>}
        </section>)}</div>
      </>}
    </>}
  </main>;
}
