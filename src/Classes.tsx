import { ClassAssignmentFields, type ClassCatalog } from "./ClassCatalogs";
import { useLoad } from "./Finance";
import { useCallback, useEffect, useState } from "react";
import { Check, X, ChevronLeft, ChevronRight } from "lucide-react";
import { api, errorText, type User } from "./api";
import { ConfirmModal, Empty, Loading, Modal, staffNav, useToast, WorkBar } from "./ui";
import { Roster } from "./Roster";
import { WeekCalendar } from "./WeekCalendar";
import { clock } from "./time";

// Attendance totals open first; bookings and the week remain secondary views.
// All recording, correction and payroll rules stay on the server.

interface Slot {
  slotId: string | null; planId: string | null; time: string | null; teacherId: string; teacher: string; regularTeacherId: string; regularTeacher: string;
  className?: string; client?: string | null; classId: string | null; people: number | null; cancelled?: number; taughtById: string | null; taughtBy: string | null;
  needsTeacher?: number;
}
interface Extra { classId: string; time: string | null; people: number | null; cancelled?: number; taughtById: string; taughtBy: string }
interface Day { date: string; today: string; beds: number; slots: Slot[]; extras: Extra[]; teachers: { id: string; name: string }[] }

const keyOf = (s: Slot) => s.slotId ?? s.planId!;
const shiftDay = (d: string, by: number) => new Date(Date.parse(`${d}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const dayTitle = (d: string, today: string) => {
  const label = new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
  const rel = d === today ? "Hoy · " : d === shiftDay(today, -1) ? "Ayer · " : d === shiftDay(today, 1) ? "Mañana · " : "";
  return rel + label.charAt(0).toUpperCase() + label.slice(1);
};
const hhmm = (t: string | null) => clock(t);
const nowHHMM = () => new Date().toTimeString().slice(0, 5);

export default function Classes({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const isAdmin = user.role === "admin";
  const [view, setView] = useState<"week" | "day">(() => (new URLSearchParams(location.search).get("vista") === "calendario" ? "week" : "day"));
  const [date, setDate] = useState<string | null>(() => new URLSearchParams(location.search).get("fecha"));
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Teacher changes for timetable slots, kept here until "Guardar cambios".
  const [sub, setSub] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [extra, setExtra] = useState(false);

  // Bookings per class (beds taken, waitlist), and the class whose list is open.
  const [beds, setBeds] = useState<Record<string, { taken: number; waitlist: number; checkedIn: number }>>({});
  const [focusTime, setFocusTime] = useState<string | null>(() => new URLSearchParams(location.search).get("hora"));
  const [roster, setRoster] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    api<Day>(`/staff/classes/day${date ? `?date=${date}` : ""}`).then((d) => {
      setDay(d); setDate(d.date);
      api<{ classes: { time: string; takenBeds: number[]; waitlist: number; checkedIn: number }[] }>(`/staff/bookings/calendar?from=${d.date}&to=${d.date}`)
        .then((r) => setBeds(Object.fromEntries(r.classes.map((k) => [k.time, { taken: k.takenBeds.length, waitlist: k.waitlist, checkedIn: k.checkedIn }])))).catch(() => setBeds({}));
    }).catch((e) => setError(errorText(e)));
  }, [date]);
  useEffect(() => { if (view === "day") load(); }, [load, view]);

  useEffect(() => {
    if (view !== "day" || !focusTime || day?.date !== date) return;
    const target = Array.from(document.querySelectorAll<HTMLElement>("[data-attendance-time]")).find((el) => el.dataset.attendanceTime === focusTime);
    if (target) { target.scrollIntoView({ block: "center" }); target.focus({ preventScroll: true }); setFocusTime(null); }
  }, [view, focusTime, day, date]);

  const pending = day ? day.slots.filter((s) => s.slotId && !s.classId && sub[s.slotId] && sub[s.slotId] !== s.teacherId) : [];
  // Leaving with unsaved teacher changes asks first.
  useEffect(() => {
    if (!pending.length) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.length]);

  const [confirmDiscard, setConfirmDiscard] = useState<null | (() => void)>(null);
  const showView = (v: "week" | "day", on?: string, time?: string) => {
    const apply = () => {
      if (v === "week") setSub({});
      if (on) setDate(on);
      setFocusTime(time ?? null);
      setView(v);
      history.replaceState(history.state, "", v === "week" ? "?vista=calendario" : `?vista=dia${on ?? date ? `&fecha=${on ?? date}` : ""}`);
    };
    if (v === "week" && pending.length) { setConfirmDiscard(() => apply); return; }
    apply();
  };

  const changeDay = (to: string) => {
    const apply = () => { setSub({}); setDate(to); };
    if (pending.length) { setConfirmDiscard(() => apply); return; }
    apply();
  };

  const saveTeachers = async () => {
    if (!day || !pending.length) return;
    setSaving(true);
    try {
      await api("/staff/classes/day/teachers", { method: "PUT", body: { date: day.date, changes: pending.map((s) => ({ scheduleId: s.slotId, teacherId: sub[s.slotId!] })) } });
      toast(pending.length === 1 ? "Cambio de maestra guardado" : `${pending.length} cambios de maestra guardados`);
      setSub({});
      load();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const record = async (slot: Slot, people: number | null, cancelled = false) => {
    const key = keyOf(slot);
    const teacherId = sub[key] || (slot.needsTeacher && !cancelled ? "" : slot.teacherId);
    if (!teacherId) return;
    setBusy(key);
    const name = day?.teachers.find((t) => t.id === teacherId)?.name ?? slot.teacher;
    try {
      const { id } = await api<{ id: string }>("/staff/classes", {
        method: "POST",
        body: { scheduleId: slot.slotId, planId: slot.planId, teacherId, date: day!.date, people, cancelled },
      });
      toast(`${name} · ${hhmm(slot.time)} · ${cancelled ? "cancelada" : `${people} ${people === 1 ? "persona" : "personas"}`}`, "ok", {
        label: "Deshacer",
        run: () => api(`/staff/classes/${id}/void`, { method: "POST" }).then(load).catch((e) => toast(errorText(e), "error")),
      });
      load();
    } catch (e) {
      toast(errorText(e), "error");
      load();
    } finally {
      setBusy(null);
    }
  };

  const correct = async (classId: string, label: string) => {
    try {
      await api(`/staff/classes/${classId}/void`, { method: "POST" });
      toast(`${label}: lista para registrar de nuevo`, "ok", { label: "Deshacer", run: () => api(`/staff/classes/${classId}/restore`, { method: "POST" }).then(load).catch((e) => toast(errorText(e), "error")) });
      load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const removeExtra = (s: Slot) =>
    api(`/staff/classes/extra/${s.planId}/void`, { method: "POST" }).then(() => { toast("Clase extra quitada"); load(); }).catch((e) => toast(errorText(e), "error"));

  const counts = Array.from({ length: (day?.beds ?? 6) + 1 }, (_, i) => i);
  const recorded = day ? day.slots.filter((s) => s.classId).length + day.extras.length : 0;
  const total = day ? day.slots.length + day.extras.length : 0;
  const isToday = day ? day.date === day.today : false;
  const future = day ? day.date > day.today : false;
  const overdue = (s: Slot) => !s.classId && (day!.date < day!.today || (isToday && (s.time ?? "") < nowHHMM()));

  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Agenda y reservas</h1>
          <a href="/staff/kiosco">Abrir kiosco de check-in</a>
          {view === "day" && day && total ? <p className="muted">{recorded} de {total} registradas</p> : null}
        </div>
        <div className="seg compact" role="radiogroup" aria-label="Vista">
          <button role="radio" aria-checked={view === "day"} className={view === "day" ? "on" : ""} onClick={() => showView("day")}>Registrar</button>
          <button role="radio" aria-checked={view === "week"} className={view === "week" ? "on" : ""} onClick={() => showView("week")}>Horario y reservas</button>
        </div>
      </div>
      {view === "week" ? <WeekCalendar onOpenDay={(d, t) => showView("day", d, t)} /> : null}
      {view === "day" ? <>
      <div className="page-head">
        <div className="day-pick">
          <button className="icon-btn" aria-label="Día anterior" title="Día anterior" onClick={() => date && changeDay(shiftDay(date, -1))}><ChevronLeft aria-hidden /></button>
          <strong>{day ? dayTitle(day.date, day.today) : "…"}</strong>
          <button className="icon-btn" aria-label="Día siguiente" title="Día siguiente" disabled={!day || day.date >= shiftDay(day.today, 6)} onClick={() => date && changeDay(shiftDay(date, 1))}><ChevronRight aria-hidden /></button>
        </div>
        {day ? <button className="small" onClick={() => setExtra(true)}>+ Clase extra</button> : null}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!day && !error ? <Loading /> : null}

      {day && total === 0 ? (
        <Empty title="No hay clases en el horario para este día">
          {isAdmin ? <>Arma el horario semanal en <a href="/admin/horario">Clases → Horario semanal</a>. Mientras, puedes agregar una clase extra.</> : "Pide a administración que cargue el horario. Mientras, puedes agregar una clase extra."}
        </Empty>
      ) : null}

      {roster && day ? <Roster date={day.date} time={roster} onClose={() => setRoster(null)} onChange={load} /> : null}
      {day ? (
        <div className="slot-grid">
          {day.slots.map((s) => {
            const key = keyOf(s);
            const head = (
              <div className="slot-head">
                <span className="slot-time">{hhmm(s.time)}{s.className ? <span className="client-tag">{s.className}</span> : null}{s.client ? <span className="client-tag on">{s.client}</span> : null}{s.planId ? <span className="client-tag">Extra</span> : null}</span>
                {s.classId ? <span className={s.cancelled ? "slot-check off" : "slot-check"} aria-hidden>{s.cancelled ? <X aria-hidden /> : <Check aria-hidden />}</span> : overdue(s) ? <span className="chip warn">Pendiente</span> : null}
                {s.time && !s.cancelled ? (
                  <button className="book-chip" onClick={() => setRoster(s.time)} aria-label={`Reservas de las ${hhmm(s.time)}`}>
                    Reservas {beds[s.time]?.taken ?? 0}/{day!.beds}{beds[s.time]?.waitlist ? ` · ${beds[s.time].waitlist} en espera` : ""}
                  </button>
                ) : null}
              </div>
            );
            if (s.classId) {
              return (
                <article key={key} id={`attendance-${key}`} data-attendance-time={s.time ?? undefined} tabIndex={-1} className="slot is-done">
                  {head}
                  <p className="slot-who"><strong>{s.taughtBy}</strong>{s.taughtById !== s.regularTeacherId ? <span className="muted"> · suplió a {s.regularTeacher}</span> : null}</p>
                  <p className="slot-count">{s.cancelled ? "Cancelada" : `${s.people} ${s.people === 1 ? "persona" : "personas"}`}</p>
                  <button className="link" onClick={() => correct(s.classId!, `${s.taughtBy} ${hhmm(s.time)}`)}>Corregir</button>
                </article>
              );
            }
            const chosen = sub[key] || (s.needsTeacher ? "" : s.teacherId);
            const unsaved = !!s.slotId && !!sub[key] && chosen !== s.teacherId;
            return (
              <article key={key} id={`attendance-${key}`} data-attendance-time={s.time ?? undefined} tabIndex={-1} className={overdue(s) ? "slot due" : unsaved ? "slot unsaved" : "slot"}>
                {head}
                {s.slotId || s.needsTeacher ? (
                  <label className="slot-who">
                    <span className="sr-only">Maestra</span>
                    <select value={chosen} onChange={(e) => setSub({ ...sub, [key]: e.target.value })}>
                      {s.needsTeacher ? <option value="">Elige una maestra activa</option> : null}
                      {day.teachers.map((t) => <option key={t.id} value={t.id}>{t.id === s.regularTeacherId ? t.name : `${t.name} (suplente)`}</option>)}
                    </select>
                    {s.needsTeacher && !chosen ? <span className="due-text small-note">Sin maestra activa</span> : unsaved ? <span className="due-text small-note">Sin guardar</span> : s.teacherId !== s.regularTeacherId ? <span className="muted small-note">Suple a {s.regularTeacher}</span> : null}
                  </label>
                ) : (
                  <p className="slot-who"><strong>{s.teacher}</strong> <button className="link small" onClick={() => removeExtra(s)}>Quitar</button></p>
                )}
                {future ? (
                  <p className="muted small-note">La asistencia se registra el día de la clase.</p>
                ) : (
                  <>
                    <p className="tag">¿Cuántas personas llegaron?</p>
                    <div className="count-pad" style={{ "--cols": counts.length } as React.CSSProperties} role="group" aria-label={`Personas en la clase de ${hhmm(s.time)}`}>
                      {counts.map((n) => <button key={n} disabled={!chosen || busy === key} onClick={() => record(s, n)} aria-label={`Registrar ${n} ${n === 1 ? "asistente" : "asistentes"} a las ${hhmm(s.time)}`}>{n}</button>)}
                    </div>
                    {s.time && beds[s.time]?.taken ? (
                      <button className="secondary full" disabled={!chosen || busy === key} onClick={() => record(s, beds[s.time!].checkedIn)}>
                        Usar llegadas registradas: {beds[s.time].checkedIn}
                      </button>
                    ) : null}
                    <button className="secondary full" disabled={busy === key} onClick={() => record(s, null, true)}>Se canceló antes</button>
                  </>
                )}
              </article>
            );
          })}
          {day.extras.map((x) => (
            <article key={x.classId} className="slot is-done">
              <div className="slot-head">
                <span className="slot-time">{hhmm(x.time)}<span className="client-tag">Extra</span></span>
                <span className="slot-check" aria-hidden><Check /></span>
              </div>
              <p className="slot-who"><strong>{x.taughtBy}</strong></p>
              <p className="slot-count">{x.cancelled ? "Cancelada" : `${x.people ?? "—"} ${x.people === 1 ? "persona" : "personas"}`}</p>
              <button className="link" onClick={() => correct(x.classId, `${x.taughtBy} ${hhmm(x.time)}`)}>Corregir</button>
            </article>
          ))}
        </div>
      ) : null}

      {pending.length ? (
        <div className="save-bar" role="status">
          <span>{pending.length === 1 ? "1 cambio de maestra sin guardar" : `${pending.length} cambios de maestra sin guardar`}</span>
          <button className="link" onClick={() => setSub({})}>Descartar</button>
          <button className="primary" disabled={saving} onClick={saveTeachers}>{saving ? "Guardando…" : "Guardar cambios"}</button>
        </div>
      ) : null}

      </> : null}
      {extra && day ? <ExtraModal date={day.date} today={day.today} beds={day.beds} teachers={day.teachers} onClose={() => setExtra(false)} onSaved={() => { setExtra(false); load(); }} /> : null}
      {confirmDiscard ? (
        <ConfirmModal
          title="Cambios sin guardar"
          body="Hay cambios de maestra sin guardar. ¿Quieres salir sin guardarlos?"
          confirmLabel="Salir sin guardar"
          danger
          onClose={() => setConfirmDiscard(null)}
          onConfirm={() => { const fn = confirmDiscard; setConfirmDiscard(null); fn(); }}
        />
      ) : null}
    </main>
  );
}

// An extra class for this day only: hour and teacher now; attendance goes in
// its card in the grid, like any other class.
function ExtraModal({ date, today, beds, teachers, onClose, onSaved }: { date: string; today: string; beds: number; teachers: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<{ teacherId: string; time: string; people: number | null }>({ teacherId: teachers[0]?.id ?? "", time: "", people: null });
  const catalog = useLoad<ClassCatalog>("/staff/classes/catalogs");
  const [typeId, setTypeId] = useState("class-default"), [sourceId, setSourceId] = useState("");
  const canCount = date <= today;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { id } = await api<{ id: string }>("/staff/classes/extra", { method: "POST", body: { date, teacherId: f.teacherId, time: f.time, classTypeId: typeId, sourceId: sourceId || null } });
      if (canCount && f.people !== null) {
        await api("/staff/classes", { method: "POST", body: { planId: id, teacherId: f.teacherId, date, people: f.people } });
        toast(`Clase extra registrada: ${f.people} ${f.people === 1 ? "persona" : "personas"}`);
      } else {
        toast("Clase extra agregada; las personas se registran en su tarjeta");
      }
      onSaved();
    } catch (err) {
      toast(errorText(err), "error");
      onSaved();
    }
  };
  return (
    <Modal title="Clase extra" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <p className="muted hint">Solo para este día: aparece en la cuadrícula. Si todavía no sabes cuántas personas van, déjalo en "Aún no se sabe" y regístralo después en su tarjeta.</p>
        <div className="form-row">
          <label><span className="tag">Hora</span>
            <select required value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })}>
              <option value="" disabled>Elige la hora</option>
              {Array.from({ length: 17 }, (_, i) => `${String(i + 5).padStart(2, "0")}:00`).map((h) => <option key={h} value={h}>{hhmm(h)}</option>)}
            </select>
          </label>
          <label><span className="tag">Maestra</span>
            <select value={f.teacherId} onChange={(e) => setF({ ...f, teacherId: e.target.value })}>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </label>
        </div>
        {catalog.data && <ClassAssignmentFields catalog={catalog.data} typeId={typeId} sourceId={sourceId} onType={setTypeId} onGroup={setSourceId} />}
        {catalog.error && <p role="alert">{catalog.error}</p>}
        {canCount ? (
          <div>
            <span className="tag">Personas <span className="muted">· opcional</span></span>
            <div className="seg compact wrap" role="radiogroup" aria-label="Personas">
              <button type="button" role="radio" aria-checked={f.people === null} className={f.people === null ? "on" : ""} onClick={() => setF({ ...f, people: null })}>Aún no se sabe</button>
              {Array.from({ length: beds + 1 }, (_, n) => (
                <button type="button" key={n} role="radio" aria-checked={f.people === n} className={f.people === n ? "on" : ""} onClick={() => setF({ ...f, people: n })}>{n}</button>
              ))}
            </div>
          </div>
        ) : null}
        <button type="submit" className="primary" disabled={!catalog.data}>{canCount && f.people !== null ? "Registrar clase extra" : "Agregar a la cuadrícula"}</button>
      </form>
    </Modal>
  );
}
