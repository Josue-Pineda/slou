import { useEffect, useMemo, useState } from "react";
import { api, ApiError, errorText } from "./api";
import { Loading, staffNav, useToast, WorkBar } from "./ui";
import type { User } from "./api";

// The weekly timetable as a board, for admins. Drag a class to another day or
// hour, drop a teacher on a class to give it to her, drop a teacher on an empty
// hour to add a class, or drop a class on the bin. On the iPad the same works by
// tapping: tap a class or a teacher, then tap where it goes.

interface Slot { id: string; teacherId: string; teacher: string; weekday: number; time: string; sourceId: string | null; client: string | null; startsOn: string | null; endsOn: string | null }
interface Client { id: string; name: string }
interface TeacherLite { id: string; name: string }
type Picked = { kind: "slot"; id: string } | { kind: "teacher"; id: string } | null;

const DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const COLORS = ["#e8d5c0", "#d6e4d2", "#d9dcef", "#f1d6d6", "#efe3bf", "#d4e6ea", "#e6d7ea", "#e2e2d6"];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const ampm = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}${t.slice(2) === ":00" ? "" : t.slice(2)} ${h < 12 ? "am" : "pm"}`; };
const liveOn = (s: Slot, d: string) => (!s.startsOn || s.startsOn <= d) && (!s.endsOn || s.endsOn >= d);

export function ScheduleBoard({ teachers }: { teachers: TeacherLite[] }) {
  const toast = useToast();
  const [data, setData] = useState<{ slots: Slot[]; clients: Client[] } | null>(null);
  const [from, setFrom] = useState(today());
  const [picked, setPicked] = useState<Picked>(null);
  const [over, setOver] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => api<{ slots: Slot[]; clients: Client[] }>("/admin/finance/schedule").then(setData).catch((e) => toast(errorText(e), "error"));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const color = useMemo(() => new Map(teachers.map((t, i) => [t.id, COLORS[i % COLORS.length]])), [teachers]);
  const shown = (data?.slots ?? []).filter((s) => liveOn(s, from));
  const hours = useMemo(() => {
    const hs = new Set(Array.from({ length: 16 }, (_, i) => `${String(i + 6).padStart(2, "0")}:00`));
    for (const s of shown) hs.add(s.time);
    return [...hs].sort();
  }, [shown]);
  const at = (d: number, t: string) => shown.find((s) => s.weekday === d && s.time === t);
  const later = from > today();
  const when = later ? ` desde el ${short(from)}` : "";

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      await load();
    } catch (e) {
      toast(e instanceof ApiError && e.code === "slot_taken" ? "Esa hora ya tiene clase ese día. Mueve o quita primero la que está." : errorText(e), "error");
    } finally {
      setBusy(false);
      setPicked(null);
      setOver(null);
    }
  };
  const nameOf = (id: string) => teachers.find((t) => t.id === id)?.name ?? "la maestra";

  // Every drop and every second tap ends here.
  const drop = (what: Picked, target: { day: number; time: string } | "bin") => {
    if (!what || busy) return;
    if (target === "bin") {
      if (what.kind !== "slot") return;
      const s = data?.slots.find((x) => x.id === what.id);
      return run(() => api(`/admin/finance/schedule/${what.id}/remove`, { method: "POST", body: later ? { lastDay: dayBefore(from) } : {} }),
        later ? `${s?.teacher} ${DAYS[(s?.weekday ?? 1) - 1]} ${ampm(s?.time ?? "")} se queda hasta el ${short(dayBefore(from))}` : `Quitada del horario`);
    }
    const occupant = at(target.day, target.time);
    if (what.kind === "slot") {
      if (occupant?.id === what.id) return setPicked(null);
      if (occupant) return toast(`A esa hora ya da clase ${occupant.teacher}. Muévela o quítala primero.`, "error");
      return run(() => api(`/admin/finance/schedule/${what.id}/move`, { method: "POST", body: { weekday: target.day, time: target.time, from } }), `Clase movida a ${DAYS[target.day - 1]} ${ampm(target.time)}${when}`);
    }
    if (occupant) {
      if (occupant.teacherId === what.id) return setPicked(null);
      return run(() => api(`/admin/finance/schedule/${occupant.id}/move`, { method: "POST", body: { teacherId: what.id, from } }), `${DAYS[target.day - 1]} ${ampm(target.time)} ahora la da ${nameOf(what.id)}${when}`);
    }
    return run(() => api("/admin/finance/schedule", { method: "POST", body: { teacherId: what.id, weekdays: [target.day], times: [target.time], startsOn: later ? from : null } }), `Clase de ${nameOf(what.id)} agregada: ${DAYS[target.day - 1]} ${ampm(target.time)}${when}`);
  };

  const cycleClient = (s: Slot) => {
    const order = [null, ...(data?.clients ?? []).map((c) => c.id)];
    const next = order[(order.indexOf(s.sourceId) + 1) % order.length];
    run(() => api(`/admin/finance/schedule/${s.id}`, { method: "PATCH", body: { sourceId: next } }), next ? `Ahora es clase de ${data?.clients.find((c) => c.id === next)?.name}` : "Ahora es clase del estudio");
  };

  const dragProps = (what: NonNullable<Picked>) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData("text/plain", JSON.stringify(what)); e.dataTransfer.effectAllowed = "move"; },
    onDragEnd: () => setOver(null),
  });
  const dropProps = (key: string, target: { day: number; time: string } | "bin") => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(key); },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); try { drop(JSON.parse(e.dataTransfer.getData("text/plain")), target); } catch { setOver(null); } },
  });
  const tapPick = (what: NonNullable<Picked>) => setPicked((p) => (p && p.kind === what.kind && p.id === what.id ? null : what));

  return (
    <section className="panel schedule-board" aria-label="Horario semanal">
      <div className="board-head">
        <h1>Horario semanal</h1>
        <label className="board-from"><span className="tag">Ver y cambiar a partir de</span>
          <input type="date" min={today()} value={from} onChange={(e) => setFrom(e.target.value || today())} />
        </label>
      </div>
      <p className="muted hint">
        Arrastra una clase a otro día u hora · suelta una maestra sobre una clase para dársela o sobre una hora vacía para agregar · arrastra a 🗑 para quitar.
        En el iPad: toca una clase o una maestra y luego toca dónde va. {later ? <strong>Los cambios empiezan el {short(from)}; antes sigue el horario de hoy.</strong> : "Los cambios empiezan hoy; las clases ya registradas no cambian."}
      </p>

      <div className="board-tools">
        <div className="board-teachers" role="group" aria-label="Maestras">
          {teachers.map((t) => (
            <button key={t.id} type="button" className={`board-teacher${picked?.kind === "teacher" && picked.id === t.id ? " picked" : ""}`} style={{ background: color.get(t.id) }}
              aria-pressed={picked?.kind === "teacher" && picked.id === t.id} onClick={() => tapPick({ kind: "teacher", id: t.id })} {...dragProps({ kind: "teacher", id: t.id })}>
              {t.name}
            </button>
          ))}
        </div>
        <button type="button" className={`board-bin${over === "bin" ? " over" : ""}${picked?.kind === "slot" ? " armed" : ""}`} aria-label="Quitar clase"
          onClick={() => picked?.kind === "slot" && drop(picked, "bin")} {...dropProps("bin", "bin")}>🗑 Quitar</button>
      </div>

      {!data ? <Loading /> : (
        <div className="board-wrap">
          <table className="board">
            <thead><tr><th />{DAYS.map((d) => <th key={d}>{d}</th>)}</tr></thead>
            <tbody>
              {hours.map((h) => (
                <tr key={h}>
                  <th scope="row">{ampm(h)}</th>
                  {DAYS.map((_, i) => {
                    const day = i + 1, key = `${day}|${h}`, s = at(day, h);
                    const target = { day, time: h };
                    return (
                      <td key={key} className={`${over === key ? "over" : ""}${picked && !s ? " armed" : ""}`} onClick={() => (picked && !(s && picked.kind === "slot" && picked.id === s.id) ? drop(picked, target) : undefined)} {...dropProps(key, target)}>
                        {s ? (
                          <div className={`board-slot${picked?.kind === "slot" && picked.id === s.id ? " picked" : ""}`} style={{ background: color.get(s.teacherId) ?? "#eee" }}
                            onClick={(e) => { if (picked?.kind === "teacher") return; e.stopPropagation(); tapPick({ kind: "slot", id: s.id }); }} {...dragProps({ kind: "slot", id: s.id })}>
                            <strong>{s.teacher}</strong>
                            {data.clients.length ? <button type="button" className={s.client ? "client-tag on" : "client-tag"} title="Cambiar grupo" onClick={(e) => { e.stopPropagation(); cycleClient(s); }}>{s.client ?? "Estudio"}</button> : null}
                            {s.startsOn && s.startsOn > today() ? <span className="small">desde {short(s.startsOn)}</span> : null}
                            {s.endsOn ? <span className="small">hasta {short(s.endsOn)}</span> : null}
                          </div>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {picked ? <p className="board-picked">{picked.kind === "slot" ? "Clase seleccionada: toca otra hora para moverla o 🗑 para quitarla." : `${nameOf(picked.id)} seleccionada: toca una clase para dársela o una hora vacía para agregarle clase.`} <button className="link" onClick={() => setPicked(null)}>Cancelar</button></p> : null}
    </section>
  );
}

// Nómina → Horario semanal: the board on its own page.
export default function SchedulePage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [teachers, setTeachers] = useState<TeacherLite[] | null>(null);
  useEffect(() => {
    api<{ teachers: (TeacherLite & { active: boolean })[] }>("/admin/finance/teachers").then((r) => setTeachers(r.teachers.filter((t) => t.active))).catch(() => setTeachers([]));
  }, []);
  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      {teachers ? <ScheduleBoard teachers={teachers} /> : <Loading />}
    </main>
  );
}
