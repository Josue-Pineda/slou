import { useCallback, useEffect, useState } from "react";
import { api, errorText, type User } from "./api";
import { Empty, Loading, Modal, staffNav, useToast, WorkBar } from "./ui";

// Reception's view of the day: the weekly timetable turned into today's
// classes. Tapping how many people came records the class in one touch,
// with "Deshacer" in the toast. Pay amounts never show here.

interface Slot { slotId: string; time: string; teacherId: string; teacher: string; client?: string | null; classId: string | null; people: number | null; cancelled?: number; taughtById: string | null; taughtBy: string | null }
interface Extra { classId: string; time: string | null; people: number | null; taughtById: string; taughtBy: string }
interface Day { date: string; today: string; slots: Slot[]; extras: Extra[]; teachers: { id: string; name: string }[] }

const COUNTS = Array.from({ length: 13 }, (_, i) => i);
const shiftDay = (d: string, by: number) => new Date(Date.parse(`${d}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const dayTitle = (d: string, today: string) => {
  const label = new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
  const rel = d === today ? "Hoy · " : d === shiftDay(today, -1) ? "Ayer · " : "";
  return rel + label.charAt(0).toUpperCase() + label.slice(1);
};
const hhmm = (t: string | null) => {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
const nowHHMM = () => new Date().toTimeString().slice(0, 5);

export default function Classes({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const isAdmin = user.role === "admin";
  const [date, setDate] = useState<string | null>(null);
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sub, setSub] = useState<Record<string, string>>({}); // slotId -> substitute teacher
  const [extra, setExtra] = useState(false);
  const [askMore, setAskMore] = useState<Slot | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<Day>(`/staff/classes/day${date ? `?date=${date}` : ""}`).then((d) => { setDay(d); setDate(d.date); }).catch((e) => setError(errorText(e)));
  }, [date]);
  useEffect(load, [load]);

  const undo = (id: string) => () =>
    api(`/staff/classes/${id}/restore`, { method: "POST" }).then(load).catch((e) => toast(errorText(e), "error"));

  const record = async (slot: Slot, people: number | null, cancelled = false) => {
    setBusy(slot.slotId);
    const teacherId = sub[slot.slotId] ?? slot.teacherId;
    const name = day?.teachers.find((t) => t.id === teacherId)?.name ?? slot.teacher;
    try {
      const { id } = await api<{ id: string }>("/staff/classes", { method: "POST", body: { scheduleId: slot.slotId, teacherId, date: day!.date, people, cancelled } });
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
      toast(`${label}: lista para registrar de nuevo`, "ok", { label: "Deshacer", run: undo(classId) });
      load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const recorded = day ? day.slots.filter((s) => s.classId).length : 0;
  const isToday = day ? day.date === day.today : false;
  const overdue = (s: Slot) => !s.classId && (day!.date < day!.today || (isToday && s.time < nowHHMM()));

  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Recepción"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Clases</h1>
          {day && day.slots.length ? <p className="muted">{recorded} de {day.slots.length} registradas</p> : null}
        </div>
        <div className="day-pick">
          <button className="icon-btn" aria-label="Día anterior" onClick={() => date && setDate(shiftDay(date, -1))}>‹</button>
          <strong>{day ? dayTitle(day.date, day.today) : "…"}</strong>
          <button className="icon-btn" aria-label="Día siguiente" disabled={!day || day.date >= day.today} onClick={() => date && setDate(shiftDay(date, 1))}>›</button>
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!day && !error ? <Loading /> : null}

      {day && day.slots.length === 0 && day.extras.length === 0 ? (
        <Empty title="No hay clases en el horario para este día">
          {isAdmin ? <>Arma el horario semanal en <a href="/admin/finanzas/maestras">Finanzas → Maestras → Horario</a>. Mientras, puedes registrar una clase extra.</> : "Pide a administración que cargue el horario. Mientras, puedes registrar una clase extra."}
        </Empty>
      ) : null}

      {day ? (
        <div className="slot-grid">
          {day.slots.map((s) =>
            s.classId ? (
              <article key={s.slotId} className="panel slot is-done">
                <div className="slot-head">
                  <span className="slot-time">{hhmm(s.time)}{s.client ? <span className="client-tag on">{s.client}</span> : null}</span>
                  <span className={s.cancelled ? "slot-check off" : "slot-check"} aria-hidden>{s.cancelled ? "×" : "✓"}</span>
                </div>
                <p className="slot-who"><strong>{s.taughtBy}</strong>{s.taughtById !== s.teacherId ? <span className="muted"> · suplió a {s.teacher}</span> : null}</p>
                <p className="slot-count">{s.cancelled ? "Cancelada" : `${s.people} ${s.people === 1 ? "persona" : "personas"}`}</p>
                <button className="link" onClick={() => correct(s.classId!, `${s.taughtBy} ${hhmm(s.time)}`)}>Corregir</button>
              </article>
            ) : (
              <article key={s.slotId} className={overdue(s) ? "panel slot due" : "panel slot"}>
                <div className="slot-head">
                  <span className="slot-time">{hhmm(s.time)}{s.client ? <span className="client-tag on">{s.client}</span> : null}</span>
                  {overdue(s) ? <span className="chip warn">Pendiente</span> : null}
                </div>
                <label className="slot-who">
                  <span className="sr-only">Maestra</span>
                  <select value={sub[s.slotId] ?? s.teacherId} onChange={(e) => setSub({ ...sub, [s.slotId]: e.target.value })}>
                    {day.teachers.map((t) => <option key={t.id} value={t.id}>{t.id === s.teacherId ? t.name : `${t.name} (suplente)`}</option>)}
                  </select>
                </label>
                <p className="tag">¿Cuántas personas llegaron?</p>
                <div className="count-pad" role="group" aria-label={`Personas en la clase de ${hhmm(s.time)}`}>
                  {COUNTS.map((n) => (
                    <button key={n} disabled={busy === s.slotId} onClick={() => record(s, n)}>{n}</button>
                  ))}
                  <button disabled={busy === s.slotId} onClick={() => setAskMore(s)}>13+</button>
                </div>
                <button className="secondary full" disabled={busy === s.slotId} onClick={() => record(s, null, true)}>Se canceló antes</button>
              </article>
            ),
          )}
        </div>
      ) : null}

      {day ? (
        <section className="panel">
          <div className="chart-head">
            <h2>Clases extra</h2>
            <button className="small" onClick={() => setExtra(true)}>+ Clase extra</button>
          </div>
          {day.extras.length === 0 ? <p className="muted">Para una clase fuera del horario: privada, reposición o especial.</p> : (
            <ul className="changes">
              {day.extras.map((x) => (
                <li key={x.classId}>
                  <strong>{hhmm(x.time)}</strong> · {x.taughtBy} · {x.people ?? "—"} personas{" "}
                  <button className="link" onClick={() => correct(x.classId, `${x.taughtBy} ${hhmm(x.time)}`)}>Quitar</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {askMore ? <MoreModal slot={askMore} onClose={() => setAskMore(null)} onPick={(n) => { setAskMore(null); record(askMore, n); }} /> : null}
      {extra && day ? <ExtraModal date={day.date} teachers={day.teachers} onClose={() => setExtra(false)} onSaved={() => { setExtra(false); load(); }} /> : null}
    </main>
  );
}

function MoreModal({ slot, onClose, onPick }: { slot: Slot; onClose: () => void; onPick: (n: number) => void }) {
  const [n, setN] = useState("13");
  return (
    <Modal title={`Clase de ${hhmm(slot.time)}`} onClose={onClose}>
      <form className="product-form" onSubmit={(e) => { e.preventDefault(); onPick(Number(n)); }}>
        <label><span className="tag">Personas</span><input type="number" inputMode="numeric" min={0} max={100} required autoFocus value={n} onChange={(e) => setN(e.target.value)} /></label>
        <button type="submit" className="primary">Registrar</button>
      </form>
    </Modal>
  );
}

function ExtraModal({ date, teachers, onClose, onSaved }: { date: string; teachers: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ teacherId: teachers[0]?.id ?? "", time: "", people: "", note: "" });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/staff/classes", { method: "POST", body: { teacherId: f.teacherId, date, time: f.time || null, people: f.people === "" ? null : Number(f.people), note: f.note || null } });
      toast("Clase extra registrada");
      onSaved();
    } catch (err) {
      toast(errorText(err), "error");
    }
  };
  return (
    <Modal title="Clase extra" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Maestra</span>
          <select value={f.teacherId} onChange={(e) => setF({ ...f, teacherId: e.target.value })}>{teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </label>
        <div className="form-row">
          <label><span className="tag">Hora</span>
            <select required value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })}>
              <option value="" disabled>Elige la hora</option>
              {Array.from({ length: 16 }, (_, i) => `${String(i + 6).padStart(2, "0")}:00`).map((h) => <option key={h} value={h}>{hhmm(h)}</option>)}
            </select>
          </label>
          <label><span className="tag">Personas</span><input type="number" inputMode="numeric" min={0} max={100} required value={f.people} onChange={(e) => setF({ ...f, people: e.target.value })} /></label>
        </div>
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input value={f.note} placeholder="Ej. Clase privada, reposición" onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button type="submit" className="primary">Guardar</button>
      </form>
    </Modal>
  );
}
