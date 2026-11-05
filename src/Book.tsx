import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, errorText } from "./api";
import { Loading, Modal } from "./ui";
import { currentSubscription, disablePush, enablePush, PUSH_WHY } from "./push";
import { clock } from "./time";

// The client's side of Phase 2: pick a day and reserve a place in class; see and cancel
// her classes. The first booking asks her to accept the studio's release.

interface Klass { teacherId?: string; classTypeId?: string; details?: { description: string | null; durationMinutes: number | null; level: string | null; imageUrl: string | null }; date: string; time: string; name: string; teacher: string; takenBeds: number[]; free: number; waitlist: number; started: boolean; mine: { id: string; bed: number | null; status: string; position?: number | null } | null }
interface Pack { terms?: string; id: string; name: string; credits: number | null; left: number | null; expiresOn: string | null }
interface MyBooking { position?: number | null; id: string; date: string; time: string; bed: number | null; status: string }
export interface Schedule { cancellationPolicy?: string; open: boolean; cancelHours: number; beds: number; waiver: { accepted: boolean; text: string }; packages: Pack[]; classes: Klass[]; bookings: MyBooking[] }

const WEEKDAY = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const dayLabel = (d: string) => { const x = new Date(`${d}T12:00:00`); return { wd: WEEKDAY[x.getDay()], n: x.getDate() }; };
const longDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
const ampm = (t: string) => clock(t);
const hoursTo = (d: string, t: string) => (new Date(`${d}T${t}:00`).getTime() - Date.now()) / 3_600_000;

const MSG: Record<string, string> = {
  no_credits: "No tienes clases disponibles para ese día. Compra un paquete abajo o en recepción.",
  class_full: "La clase se llenó. Puedes unirte a la lista de espera.",
  bed_taken: "La disponibilidad cambió. Intenta reservar de nuevo.",
  weekly_limit: "Llegaste al límite de clases de esta semana.",
  class_started: "Esa clase ya empezó.",
  too_far_ahead: "Esa fecha todavía no está abierta.",
  already_booked: "Ya estás en esa clase.",
  booking_closed: "Las reservas en la app aún no están abiertas. Reserva en recepción.",
};
const say = (e: unknown) => (e instanceof ApiError && MSG[e.code]) || errorText(e);

export function useSchedule() {
  const [data, setData] = useState<Schedule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { api<Schedule>("/me/schedule").then(setData).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  return { data, error, load };
}

export function BookTab({ s, reload }: { s: Schedule; reload: () => void }) {
  const days = useMemo(() => [...new Set(s.classes.map((k) => k.date))], [s.classes]);
  const [teacher, setTeacher] = useState(""), [type, setType] = useState(""), [period, setPeriod] = useState(""), [available, setAvailable] = useState(false);
  const teachers = [...new Map(s.classes.map((k) => [k.teacherId ?? k.teacher, k.teacher])).entries()];
  const types = [...new Map(s.classes.map((k) => [k.classTypeId ?? k.name, k.name])).entries()];
  const [day, setDay] = useState(days[0] ?? "");
  const [open, setOpen] = useState<Klass | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [waiver, setWaiver] = useState<{ notes: string; ok: boolean; waitlist: boolean } | null>(null);
  useEffect(() => { if (!days.includes(day)) setDay(days[0] ?? ""); }, [days, day]);
  if (!s.open) return <p className="muted center-note">Las reservas en la app abren pronto. Mientras tanto, reserva en recepción.</p>;
  const list = s.classes.filter((k) => k.date === day && (!teacher || (k.teacherId ?? k.teacher) === teacher) && (!type || (k.classTypeId ?? k.name) === type) && (!period || (period === "morning" ? k.time < "12:00" : k.time >= "12:00")) && (!available || (!k.started && k.free > 0)));
  const credits = s.packages.reduce((n, p) => (p.left == null || n == null ? null : n + p.left), 0 as number | null);

  const confirm = async (waitlist: boolean, signed = false) => {
    if (!open) return;
    if (!s.waiver.accepted && !signed) return setWaiver({ notes: "", ok: false, waitlist });
    setBusy(true); setMsg(null);
    try {
      await api("/me/bookings", { method: "POST", body: { date: open.date, time: open.time, waitlist } });
      setOpen(null); reload();
    } catch (e) { setMsg(say(e)); reload(); } finally { setBusy(false); }
  };
  const acceptWaiver = async () => {
    if (!waiver?.ok) return;
    await api("/me/waiver", { method: "POST", body: { accept: true, notes: waiver.notes } });
    const waitlist = waiver.waitlist;
    setWaiver(null);
    await confirm(waitlist, true); // the booking she was making goes through
  };

  return (
    <section className="book" aria-label="Reservar">
      <p className="credits-line">{s.packages.length ? <>Te {credits === 1 ? "queda" : "quedan"} <strong>{credits == null ? "clases ilimitadas" : `${credits} ${credits === 1 ? "clase" : "clases"}`}</strong> · {s.packages[0].name}</> : <>No tienes clases disponibles. Compra un paquete abajo o en recepción.</>}</p>
      <h3 className="booking-date">{day ? longDay(day) : "Próximas clases"}</h3>
      <div className="day-strip" aria-label="Día">
        {days.map((d) => { const l = dayLabel(d); return (
          <button key={d} aria-pressed={d === day} className={d === day ? "day on" : "day"} onClick={() => setDay(d)}><span>{l.wd}</span><strong>{l.n}</strong></button>
        ); })}
      </div>
      <fieldset className="booking-filters"><legend>Filtrar clases</legend>
        <label htmlFor="book-teacher">Maestra<select id="book-teacher" name="teacher" value={teacher} onChange={(e) => setTeacher(e.target.value)}><option value="">Todas</option>{teachers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label htmlFor="book-type">Tipo de clase<select id="book-type" name="type" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos</option>{types.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label htmlFor="book-period">Horario<select id="book-period" name="period" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="">Todo el día</option><option value="morning">Mañana</option><option value="afternoon">Tarde</option></select></label>
        <label className="toggle"><input name="available" type="checkbox" checked={available} onChange={(e) => setAvailable(e.target.checked)} />Con lugares</label>
        {(teacher || type || period || available) && <button className="ghost" onClick={() => { setTeacher(""); setType(""); setPeriod(""); setAvailable(false); }}>Limpiar filtros</button>}
      </fieldset>
      <p role="status" className="muted small">{list.length} {list.length === 1 ? "clase" : "clases"}</p>
      {list.length === 0 ? <p className="muted center-note">No hay clases este día.</p> : (
        <ul className="class-list">
          {list.map((k) => (
            <li key={k.time}>
              <button className="class-row" disabled={k.started} onClick={() => { setOpen(k); setMsg(null); }}>
                <span className="class-time">{ampm(k.time)}</span>
                <span className="class-info"><strong>{k.name}</strong><span className="muted">con {k.teacher}</span></span>
                <span className={`class-spots${k.mine ? " mine" : k.free === 0 ? " full" : ""}`}>
                  {k.mine ? (k.mine.status === "waitlist" ? "En espera" : "Lugar reservado") : k.started ? "Empezó" : k.free === 0 ? "Llena" : `${k.free} ${k.free === 1 ? "lugar" : "lugares"}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <Modal title={`${open.name} · ${ampm(open.time)}`} onClose={() => setOpen(null)}>
          <p className="muted">{longDay(open.date)} · con {open.teacher}</p>
          {open.details?.imageUrl && <img className="class-detail-image" src={open.details.imageUrl} alt={open.name} />}
          {open.details?.description && <p>{open.details.description}</p>}
          {(open.details?.durationMinutes || open.details?.level) && <p className="muted">{[open.details.durationMinutes ? `${open.details.durationMinutes} min` : null, open.details.level].filter(Boolean).join(" · ")}</p>}
          {open.mine?.status === "waitlist" && open.mine.position && <p>Posición {open.mine.position} en espera</p>}
          {open.mine ? <p>{open.mine.status === "waitlist" ? "Estás en la lista de espera." : "Tu lugar está reservado."} Puedes cancelar en Mis clases.</p> : open.free > 0 ? (
            <>
              <p className="muted">{open.free} {open.free === 1 ? "lugar disponible" : "lugares disponibles"}.</p>
              {msg ? <p className="error">{msg}</p> : null}
              <button className="primary" disabled={busy} onClick={() => confirm(false)}>{busy ? "Reservando…" : "Reservar lugar"}</button>
            </>
          ) : (
            <>
              <p>La clase está llena{open.waitlist ? ` y hay ${open.waitlist} en espera` : ""}. Si alguien cancela, te damos su lugar y aparece en Mis clases.</p>
              {msg ? <p className="error">{msg}</p> : null}
              <button className="primary" disabled={busy} onClick={() => confirm(true)}>Unirme a la lista de espera</button>
            </>
          )}
          <p className="muted small">{s.cancellationPolicy ?? `Puedes cancelar hasta ${s.cancelHours} h antes. Después, la clase se descuenta.`}</p>
        </Modal>
      ) : null}

      {waiver ? (
        <Modal title="Antes de tu primera clase" onClose={() => setWaiver(null)}>
          <p className="waiver-text">{s.waiver.text}</p>
          <label><span className="tag">¿Alguna lesión o condición que debamos saber? <span className="muted">(opcional)</span></span>
            <textarea className="msg-text" rows={3} value={waiver.notes} onChange={(e) => setWaiver({ ...waiver, notes: e.target.value })} placeholder="Ej. dolor de espalda baja, embarazo de 4 meses" />
          </label>
          <label className="waiver-check"><input type="checkbox" checked={waiver.ok} onChange={(e) => setWaiver({ ...waiver, ok: e.target.checked })} /> Leí y acepto</label>
          <button className="primary" disabled={!waiver.ok} onClick={acceptWaiver}>Aceptar y reservar</button>
        </Modal>
      ) : null}
    </section>
  );
}

// Turn reminders on or off for this phone.
function Reminders() {
  const [on, setOn] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { currentSubscription().then((s) => setOn(!!s)).catch(() => setOn(false)); }, []);
  const toggle = async () => {
    setNote(null);
    try {
      if (on) { await disablePush(); setOn(false); return; }
      const why = await enablePush();
      if (why) setNote(PUSH_WHY[why] ?? why); else { setOn(true); setNote("Listo: te avisamos antes de cada clase."); }
    } catch (e) { setNote(errorText(e)); }
  };
  if (on === null) return null;
  return (
    <div className="reminders">
      <div><strong>Recordatorios de clase</strong><span className="muted block small">{on ? "Activados en este celular" : "Te avisamos antes de tu clase"}</span></div>
      <button className={on ? "secondary small" : "primary small"} onClick={toggle}>{on ? "Desactivar" : "Activar"}</button>
      {note ? <p className="muted small reminders-note">{note}</p> : null}
    </div>
  );
}

export function MyClassesTab({ s, reload }: { s: Schedule; reload: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [detail, setDetail] = useState<Klass | null>(null);
  const cancel = async (b: MyBooking) => {
    const late = b.status === "booked" && hoursTo(b.date, b.time) < s.cancelHours;
    if (!window.confirm(b.status === "waitlist" ? "¿Salir de la lista de espera? No se descontará una clase." : late ? `Faltan menos de ${s.cancelHours} h: si cancelas, la clase se descuenta de tu paquete. ¿Cancelar de todos modos?` : (s.cancellationPolicy ?? "¿Cancelar esta clase?"))) return;
    try { await api(`/me/bookings/${b.id}/cancel`, { method: "POST" }); setMsg(late ? "Cancelada. Se descontó la clase por cancelar tarde." : "Cancelada. Tu clase regresó a tu paquete."); reload(); }
    catch (e) { setMsg(say(e)); }
  };
  return (
    <section className="my-classes" aria-label="Mis clases">
      {msg ? <p className="notice">{msg}</p> : null}
      <Reminders />
      {detail && <Modal title={detail.name} onClose={() => setDetail(null)}><p>{longDay(detail.date)} · {ampm(detail.time)} · {detail.teacher}</p>{detail.details?.imageUrl && <img className="class-detail-image" src={detail.details.imageUrl} alt="" />}{detail.details?.description && <p>{detail.details.description}</p>}<p>{[detail.details?.durationMinutes ? `${detail.details.durationMinutes} min` : null, detail.details?.level].filter(Boolean).join(" · ")}</p></Modal>}
      {s.bookings.length === 0 ? <p className="muted center-note">No tienes clases reservadas.</p> : (
        <ul className="class-list">
          {s.bookings.map((b) => {
            const k = s.classes.find((x) => x.date === b.date && x.time === b.time);
            return (
              <li key={b.id} className="my-class">
                <div><strong>{k?.name ?? "Clase"} · {ampm(b.time)}</strong><span className="muted block">{longDay(b.date)}{k ? ` · con ${k.teacher}` : ""}</span>
                  <span className="tag">{b.status === "waitlist" ? `Lista de espera${b.position ? ` · posición ${b.position}` : ""}` : "Lugar reservado"}</span></div>
                {k && <button className="link" onClick={() => setDetail(k)}>Ver clase</button>}<button className="link danger" onClick={() => cancel(b)}>Cancelar</button>
              </li>
            );
          })}
        </ul>
      )}
      {s.packages.length ? (
        <div className="my-packs">
          <h2 className="tag">Tus paquetes</h2>
          {s.packages.map((p) => <p key={p.id}><strong>{p.name}</strong> · {p.left == null ? "ilimitadas" : `${p.left} ${p.left === 1 ? "clase" : "clases"}`}{p.terms ? ` · ${p.terms}` : ""}{p.expiresOn ? ` · vence ${new Date(`${p.expiresOn}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}` : ""}</p>)}
        </div>
      ) : null}
    </section>
  );
}

export function ScheduleLoading() { return <Loading text="Cargando clases…" />; }
