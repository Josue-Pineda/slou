import { ClassAssignmentFields, type ClassCatalog } from "./ClassCatalogs";
import { useEffect, useMemo, useState } from "react";
import { Settings2, Trash2 } from "lucide-react";
import { api, ApiError, errorText, studioBeds } from "./api";
import { Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";
import type { User } from "./api";
import { clock } from "./time";
import { FituneCalendarReview } from "./FituneCalendarReview";

// The weekly timetable as a board, for admins. Drag a class to another day or
// hour, drop a teacher on a class to give it to her, drop a teacher on an empty
// hour to add a class, or drop a class on the bin. On the iPad the same works by
// tapping: tap a class or a teacher, then tap where it goes.

interface Slot { id: string; teacherId: string; teacher: string; weekday: number; time: string; sourceId: string | null; client: string | null; startsOn: string | null; endsOn: string | null; classTypeId: string; className?: string | null; platformCaps?: string | null }
interface Client { id: string; name: string }
interface TeacherLite { id: string; name: string }
interface Timetable { slots: Slot[]; clients: Client[]; catalogs: ClassCatalog; displayHours: string[] }
type Picked = { kind: "slot"; id: string } | { kind: "teacher"; id: string } | null;

const DAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const COLORS = ["#e8d5c0", "#d6e4d2", "#d9dcef", "#f1d6d6", "#efe3bf", "#d4e6ea", "#e6d7ea", "#e2e2d6"];
const REGULAR_HOURS = ["07:00", "08:00", "09:00", "10:00", "11:00", "17:00", "18:00", "19:00", "20:00"];
const OPTIONAL_HOURS = ["06:00", "12:00", "13:00", "14:00", "15:00", "16:00", "21:00"];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
// Compact for the board: "7 am", "7:30 am".
const ampm = (t: string) => clock(t).replace(":00 ", " ");
const liveOn = (s: Slot, d: string) => (!s.startsOn || s.startsOn <= d) && (!s.endsOn || s.endsOn >= d);

export function ScheduleBoard({ teachers }: { teachers: TeacherLite[] }) {
  const toast = useToast();
  const [data, setData] = useState<Timetable | null>(null);
  const [from, setFrom] = useState(today());
  const [picked, setPicked] = useState<Picked>(null);
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState<Slot | null>(null);
  const [editingHours, setEditingHours] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mobileDay, setMobileDay] = useState(() => ((new Date(`${today()}T12:00:00`).getDay() + 6) % 7) + 1);
  const [showFreeHours, setShowFreeHours] = useState(false);

  const load = () => api<Timetable>("/admin/finance/schedule").then(setData).catch((e) => toast(errorText(e), "error"));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useRefreshOnReturn(load);

  const color = useMemo(() => new Map(teachers.map((t, i) => [t.id, COLORS[i % COLORS.length]])), [teachers]);
  const shown = (data?.slots ?? []).filter((s) => liveOn(s, from));
  const hours = [...new Set([...REGULAR_HOURS, ...(data?.displayHours ?? []), ...shown.map((slot) => slot.time)])].sort();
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
        Arrastra una clase a otro día u hora · suelta una maestra sobre una clase para dársela o sobre una hora vacía para agregar · arrastra a «Quitar» para borrarla.
        En el iPad: toca una clase o una maestra y luego toca dónde va. {later ? <strong>Los cambios empiezan el {short(from)}; antes sigue el horario de hoy.</strong> : "Los cambios empiezan hoy; las clases ya registradas no cambian."}
      </p>

      <FituneCalendarReview />

      <div className="board-tools">
        <div className="board-teachers" role="group" aria-label="Maestras">
          {teachers.map((t) => (
            <button key={t.id} type="button" className={`board-teacher${picked?.kind === "teacher" && picked.id === t.id ? " picked" : ""}`} style={{ background: color.get(t.id) }}
              aria-pressed={picked?.kind === "teacher" && picked.id === t.id} onClick={() => tapPick({ kind: "teacher", id: t.id })} {...dragProps({ kind: "teacher", id: t.id })}>
              {t.name}
            </button>
          ))}
        </div>
        <div className="board-actions">
          <button type="button" className="secondary" disabled={!data} onClick={() => setEditingHours(true)}>Personalizar horas</button>
          <button type="button" className={`board-bin${over === "bin" ? " over" : ""}${picked?.kind === "slot" ? " armed" : ""}`} aria-label="Quitar clase"
            onClick={() => picked?.kind === "slot" && drop(picked, "bin")} {...dropProps("bin", "bin")}><Trash2 className="btn-icon" aria-hidden />Quitar</button>
        </div>
      </div>

      {!data ? <Loading /> : (
        <>
          {/* Mobile day-by-day view (< 768px): avoids two-axis scrolling on a phone while keeping full tap-to-assign/move. */}
          <div className="board-mobile" aria-label="Horario por día">
            <div className="board-day-pills" role="tablist" aria-label="Día de la semana">
              {DAYS.map((label, i) => {
                const dayNum = i + 1;
                const count = shown.filter((s) => s.weekday === dayNum).length;
                const on = mobileDay === dayNum;
                return (
                  <button key={label} type="button" role="tab" aria-selected={on} className={`board-day-pill${on ? " on" : ""}`} onClick={() => setMobileDay(dayNum)}>
                    <span>{label}</span>
                    <span className="board-day-count">{count}</span>
                  </button>
                );
              })}
            </div>
            {(() => {
              const showEmpty = showFreeHours || !!picked;
              const visibleHours = showEmpty ? hours : hours.filter((h) => !!at(mobileDay, h));
              return (
                <>
                  {!visibleHours.length ? <p className="muted small-note">Sin clases programadas el {DAYS[mobileDay - 1]}.</p> : (
                    <ul className="board-mobile-list">
                      {visibleHours.map((h) => {
                        const s = at(mobileDay, h);
                        const target = { day: mobileDay, time: h };
                        const canDrop = !!picked && !(s && picked.kind === "slot" && picked.id === s.id);
                        return (
                          <li key={h} className={`board-mobile-row${canDrop && !s ? " armed" : ""}`}>
                            <span className="board-mobile-hour">{ampm(h)}</span>
                            {s ? (
                              <div className={`board-slot${picked?.kind === "slot" && picked.id === s.id ? " picked" : ""}`} style={{ background: color.get(s.teacherId) ?? "#eee" }}
                                onClick={() => (picked?.kind === "teacher" ? drop(picked, target) : tapPick({ kind: "slot", id: s.id }))}>
                                <span className="board-slot-top">
                                  <strong>{s.teacher}</strong>
                                  <button type="button" className="board-gear" aria-label={`Nombre y lugares de la clase de ${s.teacher}`} onClick={(e) => { e.stopPropagation(); setEditing(s); }}><Settings2 aria-hidden /></button>
                                </span>
                                {s.className ? <span className="small">{s.className}</span> : null}
                                <span className="client-tag">{s.client ?? data.catalogs.groups.find((g) => g.id === "studio")?.name}</span>
                                {s.startsOn && s.startsOn > today() ? <span className="small">desde {short(s.startsOn)}</span> : null}
                                {s.endsOn ? <span className="small">hasta {short(s.endsOn)}</span> : null}
                              </div>
                            ) : (
                              <button type="button" className="secondary small board-mobile-empty" disabled={!canDrop} onClick={() => canDrop && drop(picked, target)}>
                                {picked?.kind === "slot" ? "Mover clase aquí" : picked?.kind === "teacher" ? `Agregar clase de ${nameOf(picked.id)}` : "Hora libre"}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {!picked ? (
                    <button type="button" className="secondary small board-mobile-toggle" onClick={() => setShowFreeHours((v) => !v)}>
                      {showFreeHours ? "Ocultar horas libres" : "Mostrar horas libres"}
                    </button>
                  ) : null}
                </>
              );
            })()}
          </div>

          <div className="board-wrap" tabIndex={0} role="region" aria-label="Cuadrícula del horario semanal">
            <table className="board" aria-label="Clases por día y hora">
              <thead><tr><th scope="col">Hora</th>{DAYS.map((d) => <th scope="col" key={d}>{d}</th>)}</tr></thead>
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
                              <span className="board-slot-top"><strong>{s.teacher}</strong>
                                <button type="button" className="board-gear" aria-label={`Nombre y lugares de la clase de ${s.teacher}`} onClick={(e) => { e.stopPropagation(); setEditing(s); }}><Settings2 aria-hidden /></button></span>
                              {s.className ? <span className="small">{s.className}</span> : null}
                              <span className="client-tag">{s.client ?? data.catalogs.groups.find((g) => g.id === "studio")?.name}</span>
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
        </>
      )}
      {data && editingHours ? <DisplayHours hours={data.displayHours} onClose={() => setEditingHours(false)} onSave={(displayHours) => {
        setData((current) => current && { ...current, displayHours });
        setEditingHours(false);
      }} /> : null}
      {editing ? <SlotSettings catalog={data!.catalogs} slot={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} /> : null}
      {picked ? <p className="board-picked">{picked.kind === "slot" ? "Clase seleccionada: toca otra hora para moverla o «Quitar» para borrarla." : `${nameOf(picked.id)} seleccionada: toca una clase para dársela o una hora vacía para agregarle clase.`} <button className="link" onClick={() => setPicked(null)}>Cancelar</button></p> : null}
    </section>
  );
}

function DisplayHours({ hours, onClose, onSave }: { hours: string[]; onClose: () => void; onSave: (hours: string[]) => void }) {
  const toast = useToast();
  const [selected, setSelected] = useState(hours);
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  const options = [...new Set([...OPTIONAL_HOURS, ...selected])].sort();
  const valid = /^(?:06|1[2-6]|21):[0-5]\d$/.test(time);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const r = await api<{ displayHours: string[] }>("/admin/finance/schedule/display-hours", {
        method: "PUT", body: { hours: valid ? [...new Set([...selected, time])] : selected },
      });
      toast("Horas visibles guardadas");
      onSave(r.displayHours);
    } catch (err) { toast(errorText(err), "error"); }
    finally { setBusy(false); }
  };

  return <Modal title="Personalizar horas" onClose={onClose}>
    <form className="product-form" onSubmit={save}>
      <p className="muted hint">Activa las filas opcionales que quieras usar (6 am, de 12 a 4 pm o 9 pm). Las clases programadas siempre se muestran.</p>
      <div className="board-hours-options" role="group" aria-label="Horas opcionales visibles">
        {options.map((hour) => <label className="check" key={hour}>
          <input type="checkbox" checked={selected.includes(hour)} onChange={(e) => {
            const checked = e.target.checked;
            setSelected((current) => checked ? [...current, hour] : current.filter((h) => h !== hour));
          }} />
          {ampm(hour)}
        </label>)}
      </div>
      <div className="board-hours-add">
        <label><span className="tag">Otra hora</span><input type="time" min="06:00" max="21:59" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <button type="button" className="secondary" disabled={!valid || busy} onClick={() => {
          setSelected((current) => [...new Set([...current, time])]);
          setTime("");
        }}>Agregar hora</button>
      </div>
      <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar horas"}</button>
    </form>
  </Modal>;
}

// Clases → Horario semanal: the board on its own page.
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

// The settings button on a class: the name clients see, and how many beds each platform may take.
const PLATFORMS = [["fitpass", "Fitpass"], ["totalpass", "TotalPass"], ["wellhub", "Wellhub"]] as const;
function SlotSettings({ slot, catalog, onClose, onSaved }: { slot: Slot; catalog: ClassCatalog; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const caps = (() => { try { return JSON.parse(slot.platformCaps ?? "{}") as Record<string, number>; } catch { return {}; } })();
  const [typeId, setTypeId] = useState(slot.classTypeId);
  const [sourceId, setSourceId] = useState(slot.sourceId ?? "");
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(PLATFORMS.map(([k]) => [k, caps[k] != null ? String(caps[k]) : ""])));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true);
    try {
      await api(`/admin/classes/slot/${slot.id}`, { method: "PATCH", body: { classTypeId: typeId, sourceId: sourceId || null, platformCaps: Object.fromEntries(PLATFORMS.map(([k]) => [k, f[k] === "" ? null : Number(f[k])])) } });
      toast("Clase actualizada");
      onSaved();
    } catch (err) { toast(errorText(err), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${DAYS[slot.weekday - 1]} ${ampm(slot.time)} · ${slot.teacher}`} onClose={onClose}>
      <form className="product-form" onSubmit={save}>
        <ClassAssignmentFields catalog={catalog} typeId={typeId} sourceId={sourceId} onType={setTypeId} onGroup={setSourceId} currentType={slot.classTypeId} currentSource={slot.sourceId ?? undefined} />
        <p className="tag">Lugares por plataforma <span className="muted">(vacío = sin tope, solo los {studioBeds} lugares)</span></p>
        <div className="form-row">
          {PLATFORMS.map(([k, label]) => <label key={k}><span className="tag">{label}</span><input type="number" min={0} max={studioBeds} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
        </div>
        <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
      </form>
    </Modal>
  );
}
