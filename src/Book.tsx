import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarPlus, CheckCircle2, Clock } from "lucide-react";
import { api, ApiError, errorText, mxn } from "./api";
import type { ForSaleRes } from "./Buy";
import { startCheckout } from "./Buy";
import { Loading, Modal } from "./ui";
import { currentSubscription, disablePush, enablePush, PUSH_WHY } from "./push";
import { clock } from "./time";

// The client's side of Phase 2: pick a day and reserve a place in class; see and cancel
// her classes. The first booking asks her to accept the studio's release.

export interface ScheduleClass {
  teacherId?: string;
  classTypeId?: string;
  details?: { description: string | null; durationMinutes: number | null; level: string | null; imageUrl: string | null };
  date: string;
  time: string;
  name: string;
  teacher: string;
  takenBeds: number[];
  free: number;
  waitlist: number;
  waitlistCount?: number;
  freeCancelUntil?: string;
  freeCancelLocal?: string;
  started: boolean;
  mine: { id: string; bed: number | null; status: string; position?: number | null } | null;
}
export interface SchedulePack {
  terms?: string;
  id: string;
  productId?: string | null;
  name: string;
  credits: number | null;
  left: number | null;
  expiresOn: string | null;
  daysLeft?: number | null;
  urgency?: "ok" | "low" | "expiring";
}
export interface MyBooking { position?: number | null; id: string; date: string; time: string; bed: number | null; status: string }
export interface RoutineSuggestion { date: string; time: string; name: string; teacher: string; free: number; reason: string }
export interface Schedule {
  cancellationPolicy?: string;
  open: boolean;
  cancelHours: number;
  reminderHours?: number;
  beds: number;
  notifyNudges?: boolean;
  waiver: { accepted: boolean; text: string };
  packages: SchedulePack[];
  classes: ScheduleClass[];
  bookings: MyBooking[];
  routineSuggestion?: RoutineSuggestion | null;
}

const WEEKDAY = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const dayLabel = (d: string) => { const x = new Date(`${d}T12:00:00`); return { wd: WEEKDAY[x.getDay()], n: x.getDate() }; };
const longDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
const ampm = (t: string) => clock(t);
const hoursTo = (d: string, t: string) => (new Date(`${d}T${t}:00`).getTime() - Date.now()) / 3_600_000;

function formatFreeCancel(localStamp?: string): string | null {
  if (!localStamp || localStamp.length < 16) return null;
  const datePart = localStamp.slice(0, 10);
  const timePart = localStamp.slice(11, 16);
  const d = new Date(`${datePart}T12:00:00`);
  const dayText = d.toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
  return `${dayText} a las ${ampm(timePart)}`;
}

// Downloads a lightweight .ics file so web clients can save their class to Apple/Google Calendar.
function downloadIcs(k: ScheduleClass) {
  const [y, mo, da] = k.date.split("-").map(Number);
  const [h, mi] = k.time.split(":").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const dur = k.details?.durationMinutes ?? 50;
  const endDate = new Date(Date.UTC(y, mo - 1, da, h, mi + dur));
  const dtStart = `${y}${pad(mo)}${pad(da)}T${pad(h)}${pad(mi)}00`;
  const dtEnd = `${endDate.getUTCFullYear()}${pad(endDate.getUTCMonth() + 1)}${pad(endDate.getUTCDate())}T${pad(endDate.getUTCHours())}${pad(endDate.getUTCMinutes())}00`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SLOU Studio//Booking//ES",
    "BEGIN:VEVENT",
    `UID:${k.date}-${k.time.replace(":", "")}@sloustudio.com.mx`,
    `DTSTART;TZID=America/Mexico_City:${dtStart}`,
    `DTEND;TZID=America/Mexico_City:${dtEnd}`,
    `SUMMARY:SLOU · ${k.name}`,
    `DESCRIPTION:Clase con ${k.teacher}. Trae calcetines antiderrapantes y llega 10 min antes.`,
    "LOCATION:SLOU Studio",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `slou-${k.date}-${k.time.replace(":", "")}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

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

export function BookTab({
  s,
  reload,
  forSale,
  initialOpen,
  onClearInitial,
}: {
  s: Schedule;
  reload: () => void;
  forSale?: ForSaleRes | null;
  initialOpen?: ScheduleClass | null;
  onClearInitial?: () => void;
}) {
  const days = useMemo(() => [...new Set(s.classes.map((k) => k.date))], [s.classes]);
  const [teacher, setTeacher] = useState(""), [type, setType] = useState(""), [period, setPeriod] = useState(""), [available, setAvailable] = useState(false);
  const teachers = [...new Map(s.classes.map((k) => [k.teacherId ?? k.teacher, k.teacher])).entries()];
  const types = [...new Map(s.classes.map((k) => [k.classTypeId ?? k.name, k.name])).entries()];
  const [day, setDay] = useState(days[0] ?? "");
  const [open, setOpen] = useState<ScheduleClass | null>(null);
  const [confirmed, setConfirmed] = useState<{ klass: ScheduleClass; waitlist: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [renewBusy, setRenewBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [waiver, setWaiver] = useState<{ notes: string; ok: boolean; waitlist: boolean } | null>(null);

  useEffect(() => { if (!days.includes(day)) setDay(days[0] ?? ""); }, [days, day]);
  useEffect(() => {
    if (!initialOpen) return;
    setDay(initialOpen.date);
    setOpen(initialOpen);
    setConfirmed(null);
    setMsg(null);
    setErrorCode(null);
    onClearInitial?.();
  }, [initialOpen, onClearInitial]);

  if (!s.open) return <p className="muted center-note">Las reservas en la app abren pronto. Mientras tanto, reserva en recepción.</p>;
  const list = s.classes.filter((k) => k.date === day && (!teacher || (k.teacherId ?? k.teacher) === teacher) && (!type || (k.classTypeId ?? k.name) === type) && (!period || (period === "morning" ? k.time < "12:00" : k.time >= "12:00")) && (!available || (!k.started && k.free > 0)));
  const credits = s.packages.reduce((n, p) => (p.left == null || n == null ? null : n + p.left), 0 as number | null);
  const primaryPack = s.packages[0] ?? null;
  const recommendedPack = forSale?.enabled && forSale.recommendedId
    ? forSale.packages.find((p) => p.id === forSale.recommendedId) ?? null
    : null;
  const routineClass = s.routineSuggestion
    ? s.classes.find((k) => k.date === s.routineSuggestion!.date && k.time === s.routineSuggestion!.time) ?? null
    : null;

  const confirm = async (waitlist: boolean, signed = false) => {
    if (!open) return;
    if (!s.waiver.accepted && !signed) return setWaiver({ notes: "", ok: false, waitlist });
    setBusy(true); setMsg(null); setErrorCode(null);
    try {
      await api("/me/bookings", { method: "POST", body: { date: open.date, time: open.time, waitlist } });
      setConfirmed({ klass: open, waitlist });
      reload();
    } catch (e) {
      setMsg(say(e));
      setErrorCode(e instanceof ApiError ? e.code : null);
      reload();
    } finally { setBusy(false); }
  };
  const acceptWaiver = async () => {
    if (!waiver?.ok) return;
    await api("/me/waiver", { method: "POST", body: { accept: true, notes: waiver.notes } });
    const waitlist = waiver.waitlist;
    setWaiver(null);
    await confirm(waitlist, true); // the booking she was making goes through
  };
  const closeModal = () => { setOpen(null); setConfirmed(null); setMsg(null); setErrorCode(null); };

  const renewRecommended = async () => {
    if (!recommendedPack) return;
    setRenewBusy(true);
    const err = await startCheckout(recommendedPack.id, "web");
    if (err) { setMsg(err); setRenewBusy(false); }
  };

  return (
    <section className="book" aria-label="Reservar">
      <p className={`credits-line${primaryPack?.urgency && primaryPack.urgency !== "ok" ? " warn" : ""}`}>
        {primaryPack ? (
          <>
            Te {credits === 1 ? "queda" : "quedan"} <strong>{credits == null ? "clases ilimitadas" : `${credits} ${credits === 1 ? "clase" : "clases"}`}</strong> · {primaryPack.name}
            {primaryPack.urgency === "expiring" && primaryPack.daysLeft != null ? ` · vence en ${primaryPack.daysLeft === 0 ? "hoy" : primaryPack.daysLeft === 1 ? "1 día" : `${primaryPack.daysLeft} días`}` : ""}
          </>
        ) : (
          <>No tienes clases disponibles. Compra un paquete abajo o en recepción.</>
        )}
      </p>

      {s.routineSuggestion && routineClass ? (
        <div className="routine-banner">
          <div>
            <span className="tag">{s.routineSuggestion.reason}</span>
            <strong>{s.routineSuggestion.name} · {ampm(s.routineSuggestion.time)}</strong>
            <span className="muted block small">{longDay(s.routineSuggestion.date)} · con {s.routineSuggestion.teacher}</span>
          </div>
          <button type="button" className="primary small" onClick={() => { setDay(routineClass.date); setOpen(routineClass); setConfirmed(null); setMsg(null); setErrorCode(null); }}>
            Reservar
          </button>
        </div>
      ) : null}

      <h3 className="booking-date">{day ? longDay(day) : "Próximas clases"}</h3>
      <div className="day-strip" aria-label="Día">
        {days.map((d) => { const l = dayLabel(d); return (
          <button key={d} aria-pressed={d === day} className={d === day ? "day on" : "day"} onClick={() => setDay(d)}><span>{l.wd}</span><strong>{l.n}</strong></button>
        ); })}
      </div>

      {/* Quick 1-tap filter chips */}
      <div className="quick-chips" role="group" aria-label="Filtros rápidos">
        <button type="button" aria-pressed={period === "morning"} className={period === "morning" ? "chip on" : "chip"} onClick={() => setPeriod(period === "morning" ? "" : "morning")}>Mañana</button>
        <button type="button" aria-pressed={period === "afternoon"} className={period === "afternoon" ? "chip on" : "chip"} onClick={() => setPeriod(period === "afternoon" ? "" : "afternoon")}>Tarde</button>
        <button type="button" aria-pressed={available} className={available ? "chip on" : "chip"} onClick={() => setAvailable((v) => !v)}>Con lugares</button>
        {(teacher || type || period || available) ? (
          <button type="button" className="link small" onClick={() => { setTeacher(""); setType(""); setPeriod(""); setAvailable(false); }}>Limpiar</button>
        ) : null}
      </div>

      {(teachers.length > 1 || types.length > 1) ? (
        <fieldset className="booking-filters"><legend>Filtrar por maestra o tipo</legend>
          {teachers.length > 1 ? (
            <label htmlFor="book-teacher">Maestra<select id="book-teacher" name="teacher" value={teacher} onChange={(e) => setTeacher(e.target.value)}><option value="">Todas</option>{teachers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          ) : null}
          {types.length > 1 ? (
            <label htmlFor="book-type">Tipo de clase<select id="book-type" name="type" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos</option>{types.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          ) : null}
        </fieldset>
      ) : null}

      <p role="status" className="muted small">{list.length} {list.length === 1 ? "clase" : "clases"}</p>
      {list.length === 0 ? <p className="muted center-note">No hay clases este día con esos filtros.</p> : (
        <ul className="class-list">
          {list.map((k) => {
            const waitN = k.waitlistCount ?? k.waitlist;
            return (
              <li key={k.time}>
                <button className="class-row" disabled={k.started} onClick={() => { setOpen(k); setConfirmed(null); setMsg(null); setErrorCode(null); }}>
                  <span className="class-time">{ampm(k.time)}</span>
                  <span className="class-info"><strong>{k.name}</strong><span className="muted">con {k.teacher}</span></span>
                  <span className={`class-spots${k.mine ? " mine" : k.free === 0 ? " full" : ""}`}>
                    {k.mine ? (k.mine.status === "waitlist" ? "En espera" : "Lugar reservado") : k.started ? "Empezó" : k.free === 0 ? (waitN > 0 ? `Llena · ${waitN} en espera` : "Llena") : `${k.free} ${k.free === 1 ? "lugar" : "lugares"}`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open ? (
        <Modal title={confirmed ? (confirmed.waitlist ? "En lista de espera" : "¡Lugar reservado!") : `${open.name} · ${ampm(open.time)}`} onClose={closeModal}>
          {confirmed ? (
            <div className="booking-confirmed">
              <div className="confirm-hero">
                <CheckCircle2 size={36} aria-hidden="true" />
                <div>
                  <strong>{confirmed.klass.name} · {ampm(confirmed.klass.time)}</strong>
                  <span className="muted block">{longDay(confirmed.klass.date)} · con {confirmed.klass.teacher}</span>
                </div>
              </div>
              <p className="muted small">
                {confirmed.waitlist
                  ? "Te avisaremos automáticamente si se libera un lugar."
                  : "Trae calcetines antiderrapantes y llega 10 minutos antes de tu clase."}
              </p>
              <div className="head-actions">
                {!confirmed.waitlist ? (
                  <button type="button" className="secondary" onClick={() => downloadIcs(confirmed.klass)}>
                    <CalendarPlus className="btn-icon" aria-hidden="true" />Agregar al calendario
                  </button>
                ) : null}
                <button type="button" className="primary" onClick={closeModal}>Reservar otra clase</button>
              </div>
            </div>
          ) : (
            <>
              <p className="muted">{longDay(open.date)} · con {open.teacher}</p>
              {open.details?.imageUrl && <img className="class-detail-image" src={open.details.imageUrl} alt={open.name} />}
              {open.details?.description && <p>{open.details.description}</p>}
              {(open.details?.durationMinutes || open.details?.level) && <p className="muted">{[open.details.durationMinutes ? `${open.details.durationMinutes} min` : null, open.details.level].filter(Boolean).join(" · ")}</p>}
              {open.mine?.status === "waitlist" && open.mine.position && <p>Posición {open.mine.position} en espera</p>}
              {open.mine ? <p>{open.mine.status === "waitlist" ? "Estás en la lista de espera." : "Tu lugar está reservado."} Puedes cancelar en Mis clases.</p> : open.free > 0 ? (
                <>
                  <p className="muted">{open.free} {open.free === 1 ? "lugar disponible" : "lugares disponibles"}.</p>
                  {formatFreeCancel(open.freeCancelLocal) ? (
                    <p className="booking-meta"><Clock className="inline-icon" aria-hidden="true" /> Cancelación sin costo hasta <strong>{formatFreeCancel(open.freeCancelLocal)}</strong>.</p>
                  ) : null}
                  <p className="muted small">Trae calcetines antiderrapantes · llega 10 min antes.</p>
                  {msg ? <p className="error" role="alert">{msg}</p> : null}
                  {errorCode === "no_credits" && recommendedPack ? (
                    <div className="head-actions">
                      <button type="button" className="primary" disabled={renewBusy} onClick={renewRecommended}>
                        {renewBusy ? "Abriendo…" : `Renovar ${recommendedPack.name} (${mxn(recommendedPack.priceCents)})`}
                      </button>
                      <a className="button secondary" href="#buy-packages" onClick={closeModal}>Ver todos</a>
                    </div>
                  ) : (
                    <button className="primary" disabled={busy} onClick={() => confirm(false)}>{busy ? "Reservando…" : "Reservar lugar"}</button>
                  )}
                </>
              ) : (
                <>
                  {(() => {
                    const waitN = open.waitlistCount ?? open.waitlist;
                    return (
                      <p>
                        {waitN > 0
                          ? `${waitN} ${waitN === 1 ? "persona" : "personas"} en lista de espera — te avisamos si se libera un lugar.`
                          : "La clase está llena. Te avisamos si se libera un lugar y aparecerá en Mis clases."}
                      </p>
                    );
                  })()}
                  {msg ? <p className="error" role="alert">{msg}</p> : null}
                  {errorCode === "no_credits" && recommendedPack ? (
                    <div className="head-actions">
                      <button type="button" className="primary" disabled={renewBusy} onClick={renewRecommended}>
                        {renewBusy ? "Abriendo…" : `Renovar ${recommendedPack.name} (${mxn(recommendedPack.priceCents)})`}
                      </button>
                      <a className="button secondary" href="#buy-packages" onClick={closeModal}>Ver todos</a>
                    </div>
                  ) : (
                    <button className="primary" disabled={busy} onClick={() => confirm(true)}>Unirme a la lista de espera</button>
                  )}
                </>
              )}
              <p className="muted small">{s.cancellationPolicy ?? `Puedes cancelar hasta ${s.cancelHours} h antes. Después, la clase se descuenta.`}</p>
            </>
          )}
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

// Turn reminders and proactive milestone/expiry nudges on or off.
function Reminders({ initialNudges }: { initialNudges: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [nudges, setNudges] = useState<boolean>(initialNudges);
  const [nudgeBusy, setNudgeBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { currentSubscription().then((s) => setOn(!!s)).catch(() => setOn(false)); }, []);
  useEffect(() => { setNudges(initialNudges); }, [initialNudges]);

  const toggle = async () => {
    setNote(null);
    try {
      if (on) { await disablePush(); setOn(false); return; }
      const why = await enablePush();
      if (why) setNote(PUSH_WHY[why] ?? why); else { setOn(true); setNote("Listo: te avisamos antes de cada clase."); }
    } catch (e) { setNote(errorText(e)); }
  };

  const toggleNudges = async () => {
    const next = !nudges;
    setNudgeBusy(true);
    setNote(null);
    try {
      await api("/me/preferences", { method: "PATCH", body: { notifyNudges: next } });
      setNudges(next);
    } catch (e) {
      setNote(errorText(e));
    } finally {
      setNudgeBusy(false);
    }
  };

  if (on === null) return null;
  return (
    <div className="reminders-stack">
      <div className="reminders">
        <div><strong>Recordatorios de clase y lista de espera</strong><span className="muted block small">{on ? "Activados en este celular" : "Te avisamos antes de tu clase o si se libera lugar"}</span></div>
        <button className={on ? "secondary small" : "primary small"} onClick={toggle}>{on ? "Desactivar" : "Activar"}</button>
        {note ? <p className="muted small reminders-note">{note}</p> : null}
      </div>
      <div className="reminders">
        <div><strong>Avisos de paquetes e hitos</strong><span className="muted block small">{nudges ? "Te avisamos si tu paquete vence pronto o cumples un hito" : "Desactivados"}</span></div>
        <button className={nudges ? "secondary small" : "primary small"} disabled={nudgeBusy} onClick={toggleNudges}>{nudges ? "Desactivar" : "Activar"}</button>
      </div>
    </div>
  );
}

export function MyClassesTab({ s, reload }: { s: Schedule; reload: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [detail, setDetail] = useState<ScheduleClass | null>(null);
  const cancel = async (b: MyBooking) => {
    const late = b.status === "booked" && hoursTo(b.date, b.time) < s.cancelHours;
    if (!window.confirm(b.status === "waitlist" ? "¿Salir de la lista de espera? No se descontará una clase." : late ? `Faltan menos de ${s.cancelHours} h: si cancelas, la clase se descuenta de tu paquete. ¿Cancelar de todos modos?` : (s.cancellationPolicy ?? "¿Cancelar esta clase?"))) return;
    try { await api(`/me/bookings/${b.id}/cancel`, { method: "POST" }); setMsg(late ? "Cancelada. Se descontó la clase por cancelar tarde." : "Cancelada. Tu clase regresó a tu paquete."); reload(); }
    catch (e) { setMsg(say(e)); }
  };
  return (
    <section className="my-classes" aria-label="Mis clases">
      {msg ? <p className="notice" role="status">{msg}</p> : null}
      <Reminders initialNudges={s.notifyNudges !== false} />
      {detail && <Modal title={detail.name} onClose={() => setDetail(null)}><p>{longDay(detail.date)} · {ampm(detail.time)} · {detail.teacher}</p>{detail.details?.imageUrl && <img className="class-detail-image" src={detail.details.imageUrl} alt="" />}{detail.details?.description && <p>{detail.details.description}</p>}<p>{[detail.details?.durationMinutes ? `${detail.details.durationMinutes} min` : null, detail.details?.level].filter(Boolean).join(" · ")}</p></Modal>}
      {s.bookings.length === 0 ? <p className="muted center-note">No tienes clases reservadas.</p> : (
        <ul className="class-list">
          {s.bookings.map((b) => {
            const k = s.classes.find((x) => x.date === b.date && x.time === b.time);
            return (
              <li key={b.id} className="my-class">
                <div><strong>{k?.name ?? "Clase"} · {ampm(b.time)}</strong><span className="muted block">{longDay(b.date)}{k ? ` · con ${k.teacher}` : ""}</span>
                  <span className="tag">{b.status === "waitlist" ? `Lista de espera${b.position ? ` · posición ${b.position}` : ""}` : "Lugar reservado"}</span></div>
                <div className="my-class-actions">
                  {k && <button className="link" onClick={() => setDetail(k)}>Ver clase</button>}
                  <button className="link danger" onClick={() => cancel(b)}>Cancelar</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {s.packages.length ? (
        <div className="my-packs">
          <h2 className="tag">Tus paquetes</h2>
          {s.packages.map((p) => (
            <p key={p.id} className={p.urgency && p.urgency !== "ok" ? "pack-line warn" : "pack-line"}>
              <strong>{p.name}</strong> · {p.left == null ? "ilimitadas" : `${p.left} ${p.left === 1 ? "clase" : "clases"}`}
              {p.terms ? ` · ${p.terms}` : ""}
              {p.expiresOn ? ` · vence ${new Date(`${p.expiresOn}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}` : ""}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function ScheduleLoading() { return <Loading text="Cargando clases…" />; }
