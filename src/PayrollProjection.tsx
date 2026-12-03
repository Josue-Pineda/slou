import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, GripVertical, Plus, RotateCcw, SlidersHorizontal, Trash2 } from "lucide-react";
import { api, errorText, mxn, pesos, type User } from "./api";
import { clock, plural } from "./time";
import { Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";
import { ComparePayrollScenarios, PayrollScenarioLibrary, SavePayrollScenario, type PayrollScenario, type ScenarioSummary } from "./PayrollScenarios";
import type { PayScheme, PayTier, PayrollEdit as Edit, PayrollRateOverride, ProjectionTeacher } from "../worker/payroll-projection";
import "./payroll-projection.css";

type Item = {
  id: string;
  date: string;
  time: string;
  name: string;
  teacherId: string | null;
  people: number;
  peopleCustom?: boolean;
  movedFrom?: { date: string; time: string };
  cents: number;
  state: "planned";
  changed?: boolean;
};
type Day = { date: string; items: Item[] };
type Totals = { weekCents: number; monthCents: number; recordedCents: number; monthRecordedCents: number };
type Week = {
  month: string;
  start: string;
  end: string;
  beds: number;
  defaultPeople: number;
  displayHours: string[];
  generalTiers: PayTier[];
  days: Day[];
  teachers: ProjectionTeacher[];
  baseline: Totals;
  totals: Totals;
  skipped: string[];
};
type Editor = { date: string; time?: string; item?: Item };
type Picked = { kind: "slot"; item: Item } | { kind: "teacher"; id: string } | null;

const COLORS = ["#e8d5c0", "#d6e4d2", "#d9dcef", "#f1d6d6", "#efe3bf", "#d4e6ea", "#e6d7ea", "#e2e2d6"];
const REGULAR_HOURS = ["07:00", "08:00", "09:00", "10:00", "11:00", "17:00", "18:00", "19:00", "20:00"];
const ALL_HOURS = ["06:00", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00"];
const weekdayLabels = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const dragTeacherType = "application/x-slou-maestra";
const dragSlotType = "application/x-slou-slot";

const dateAt = (iso: string) => new Date(`${iso}T12:00:00Z`);
const shift = (iso: string, days: number) => new Date(dateAt(iso).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const monday = (iso: string) => shift(iso, -((dateAt(iso).getUTCDay() + 6) % 7));
const nextMonth = (month: string, by: number) => {
  const date = dateAt(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
};
const weeksOf = (month: string) => {
  const result: string[] = [];
  for (let start = monday(`${month}-01`); start < `${nextMonth(month, 1)}-01`; start = shift(start, 7)) result.push(start);
  return result;
};
const monthLabel = (month: string) => dateAt(`${month}-01`).toLocaleDateString("es-MX", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDay = (date: string) => dateAt(date).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (date: string) => dateAt(date).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const studioToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Mexico_City", dateStyle: "short" }).format();
const ampm = (t: string) => clock(t).replace(":00 ", " ");
const hourNum = (t: string) => Number(t.slice(0, 2));
const activeCount = (day: Day) => day.items.filter((i) => i.teacherId !== null).length;
const isUnpaid = (t: { scheme: PayScheme; rateCents: number | null }) => t.scheme === "per_class_flat" && !t.rateCents;
const schemeLabel = (t: { scheme: PayScheme; rateCents: number | null; tiers?: PayTier[] }) => {
  if (t.scheme === "weekly_fixed") return `${mxn(t.rateCents ?? 0)} / semana`;
  if (isUnpaid(t)) return "Socia · sin pago";
  if (t.scheme === "per_class_flat") return `${mxn(t.rateCents ?? 0)} / clase`;
  if (t.tiers?.length) {
    return t.tiers.map((tier, idx) => {
      const next = t.tiers![idx + 1];
      const range = tier.minPeople === 0 && next?.minPeople === 1 ? "0p" : next ? `${tier.minPeople}–${next.minPeople - 1}p` : `${tier.minPeople}+p`;
      return `${range} ${mxn(tier.rateCents)}`;
    }).join(" · ");
  }
  return "Según asistencia";
};

function getWeek(
  month: string,
  week: string,
  edits: Edit[] = [],
  rates: PayrollRateOverride[] = [],
  defaultPeople = 6,
  allowStale = false,
) {
  const params = new URLSearchParams({ projection: month, week, defaultPeople: String(defaultPeople) });
  if (edits.length) params.set("edits", JSON.stringify(edits));
  if (rates.length) params.set("rates", JSON.stringify(rates));
  if (allowStale && edits.length) params.set("allowStale", "1");
  return api<Week>(`/admin/finance/payroll?${params}`);
}

export default function PayrollProjection({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const today = studioToday();
  const [date, setDate] = useState(today);
  const [view, setView] = useState<"week" | "month">("week");
  const [defaultPeople, setDefaultPeople] = useState(6);
  const [showAllHours, setShowAllHours] = useState(false);
  const [data, setData] = useState<Week[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [rateEditor, setRateEditor] = useState<ProjectionTeacher | null>(null);
  const [picked, setPicked] = useState<Picked>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<"teacher" | "slot" | null>(null);
  const [reload, setReload] = useState(0);
  const [scenario, setScenario] = useState<ScenarioSummary | null>(null);
  const [dirty, setDirty] = useState(false);
  const [dialog, setDialog] = useState<"save" | "library" | "compare" | null>(null);

  const drafts = useRef(new Map<string, Edit[]>());
  const rateDrafts = useRef<PayrollRateOverride[]>([]);

  const month = date.slice(0, 7);
  const start = monday(date);
  const monthWeeks = useMemo(() => weeksOf(month), [month]);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    Promise.all(monthWeeks.map((week) => getWeek(month, week, drafts.current.get(week), rateDrafts.current, defaultPeople, true)))
      .then((result) => { if (current) setData(result); })
      .catch((e) => { if (current) setError(errorText(e)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [month, monthWeeks, defaultPeople, reload]);

  useRefreshOnReturn(() => { if (!saving && !editor && !rateEditor && !dialog) refresh(); });

  const weeks = data[0]?.month === month ? data : [];
  const week = weeks.find((w) => w.start === start);
  const activeTeachers = useMemo(() => (week?.teachers ?? []).filter((t) => t.active), [week]);
  const monthTeachers = useMemo(() =>
    [...new Map(weeks.flatMap((w) => w.teachers.map((t) => [t.id, t] as const))).values()]
      .sort((a, b) => a.name.localeCompare(b.name, "es")),
  [weeks]);
  const teacherColor = useMemo(() => new Map(monthTeachers.map((t, i) => [t.id, COLORS[i % COLORS.length]])), [monthTeachers]);
  const names = useMemo(() => new Map((week?.teachers ?? []).map((t) => [t.id, t.name])), [week]);

  const monthDays = weeks.flatMap((w) => w.days);
  const pickedDay = week?.days.find((d) => d.date === date);
  const editCount = weeks.reduce((sum, w) => sum + (drafts.current.get(w.start)?.length ?? 0), 0);
  const rateCount = rateDrafts.current.length;
  const hasSimChanges = editCount > 0 || rateCount > 0;
  const skipped = weeks.reduce((sum, w) => sum + w.skipped.length, 0);

  const sum = weeks.reduce((out, w) => ({
    monthCents: out.monthCents + w.totals.monthCents,
    baseline: out.baseline + w.baseline.monthCents,
    monthClasses: out.monthClasses + w.days.filter((d) => d.date.startsWith(month)).reduce((n, d) => n + activeCount(d), 0),
  }), { monthCents: 0, baseline: 0, monthClasses: 0 });
  const weekClassCount = (week?.days ?? []).reduce((n, d) => n + activeCount(d), 0);

  const teacherStats = (days: Day[]) => {
    const stats = new Map<string, { cents: number; classes: number }>();
    for (const day of days) for (const item of day.items) {
      if (!item.teacherId) continue;
      const cur = stats.get(item.teacherId) ?? { cents: 0, classes: 0 };
      cur.cents += item.cents;
      cur.classes += 1;
      stats.set(item.teacherId, cur);
    }
    return stats;
  };
  const weeklyStats = teacherStats(week?.days ?? []);
  const monthlyStats = teacherStats(monthDays.filter((d) => d.date.startsWith(month)));

  const weekActiveItems = useMemo(() =>
    (week?.days ?? []).flatMap((d) => d.items.filter((i) => i.teacherId !== null)),
  [week]);
  const removedItems = useMemo(() =>
    (week?.days ?? []).flatMap((d) => d.items.filter((i) => i.teacherId === null)),
  [week]);

  const hours = useMemo(() => {
    const base = showAllHours ? ALL_HOURS : [...REGULAR_HOURS, ...(week?.displayHours ?? [])];
    const used = weekActiveItems.map((i) => i.time);
    return [...new Set([...base, ...used])].sort();
  }, [showAllHours, week, weekActiveItems]);

  const cellItem = useCallback((dayIso: string, time: string) =>
    week?.days.find((d) => d.date === dayIso)?.items.find((i) => i.teacherId !== null && i.time === time),
  [week]);

  const removedAt = useCallback((dayIso: string, time: string) =>
    removedItems.find((i) => i.date === dayIso && i.time === time),
  [removedItems]);

  async function commitWeekEdits(key: string, mutate: (current: Edit[]) => Edit[]) {
    if (saving || loading) return;
    const updated = mutate([...(drafts.current.get(key) ?? [])]);
    setSaving(true);
    setError(null);
    try {
      const stale = new Set(weeks.find((w) => w.start === key)?.skipped);
      for (const e of updated) stale.delete(e.id);
      const next = await getWeek(month, key, updated.filter((entry) => !stale.has(entry.id)), rateDrafts.current, defaultPeople);
      if (updated.length) drafts.current.set(key, updated);
      else drafts.current.delete(key);
      setData((values) => values.map((value) => value.start === key ? { ...next, skipped: [...stale] } : value));
      setDirty(true);
      setEditor(null);
      setPicked(null);
      setOver(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function commitRates(nextRates: PayrollRateOverride[]) {
    if (saving || loading) return;
    setSaving(true);
    setError(null);
    try {
      const result = await Promise.all(monthWeeks.map((w) => getWeek(month, w, drafts.current.get(w), nextRates, defaultPeople, true)));
      rateDrafts.current = nextRates;
      setData(result);
      setDirty(true);
      setRateEditor(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  function upsertEdit(list: Edit[], edit: Edit, removeExtraId?: string) {
    const filtered = list.filter((x) => x.id !== edit.id && x.id !== removeExtraId);
    filtered.push(edit);
    return filtered;
  }

  function applySingleEdit(edit: Edit, dayIso: string, removeId?: string) {
    const key = monday(dayIso);
    void commitWeekEdits(key, (current) => {
      const without = current.filter((x) => x.id !== edit.id && x.id !== removeId);
      // Removing an extra:* class deletes it cleanly instead of keeping a tombstone.
      if (edit.id.startsWith("extra:") && edit.teacherId === null) return without;
      without.push(edit);
      return without;
    });
  }

  function removeSlot(item: Item) {
    const key = monday(item.date);
    void commitWeekEdits(key, (current) => {
      const without = current.filter((x) => x.id !== item.id);
      if (item.id.startsWith("extra:")) return without;
      without.push({ id: item.id, teacherId: null, people: 0 });
      return without;
    });
  }

  function restoreRemoved(item: Item) {
    if (cellItem(item.date, item.time)) {
      toast("Esa hora ya está ocupada. Mueve o quita primero la clase que está ahí.", "error");
      return;
    }
    const key = monday(item.date);
    void commitWeekEdits(key, (current) => current.filter((x) => x.id !== item.id));
  }

  function assignTeacherToCell(teacherId: string, dayIso: string, time: string) {
    if (!activeTeachers.some((t) => t.id === teacherId)) return;
    const occupant = cellItem(dayIso, time);
    if (occupant) {
      if (occupant.teacherId === teacherId) { setPicked(null); return; }
      applySingleEdit(buildEditForSlot(occupant, { teacherId }), dayIso);
      return;
    }
    // Reuse a previously removed scheduled slot at this exact cell if present.
    const removed = removedAt(dayIso, time);
    if (removed) {
      applySingleEdit({ id: removed.id, teacherId, people: null }, dayIso);
      return;
    }
    applySingleEdit({ id: `extra:${dayIso}:${time}`, teacherId, people: null, date: dayIso, time }, dayIso);
  }

  function moveOrSwapSlot(source: Item, targetDate: string, targetTime: string) {
    if (source.date === targetDate && source.time === targetTime) { setPicked(null); return; }
    const key = monday(targetDate);
    if (monday(source.date) !== key) return;
    const targetOccupant = cellItem(targetDate, targetTime);

    void commitWeekEdits(key, (current) => {
      let next = [...current];
      const peopleOf = (it: Item) => (it.peopleCustom ? it.people : null);
      if (source.id.startsWith("extra:")) {
        next = next.filter((x) => x.id !== source.id);
        const newExtraId = `extra:${targetDate}:${targetTime}`;
        next = upsertEdit(next, { id: newExtraId, teacherId: source.teacherId, people: peopleOf(source), date: targetDate, time: targetTime });
      } else {
        const orig = source.movedFrom ?? { date: source.date, time: source.time };
        const backHome = orig.date === targetDate && orig.time === targetTime;
        next = upsertEdit(next, {
          id: source.id,
          teacherId: source.teacherId,
          people: peopleOf(source),
          ...(backHome ? {} : { date: targetDate, time: targetTime }),
        });
      }

      if (targetOccupant) {
        if (targetOccupant.id.startsWith("extra:")) {
          next = next.filter((x) => x.id !== targetOccupant.id);
          const swappedId = `extra:${source.date}:${source.time}`;
          next = upsertEdit(next, { id: swappedId, teacherId: targetOccupant.teacherId, people: peopleOf(targetOccupant), date: source.date, time: source.time });
        } else {
          const orig = targetOccupant.movedFrom ?? { date: targetOccupant.date, time: targetOccupant.time };
          const backHome = orig.date === source.date && orig.time === source.time;
          next = upsertEdit(next, {
            id: targetOccupant.id,
            teacherId: targetOccupant.teacherId,
            people: peopleOf(targetOccupant),
            ...(backHome ? {} : { date: source.date, time: source.time }),
          });
        }
      }
      return next;
    });
  }

  function handleCellDrop(event: DragEvent, targetDate: string, targetTime: string) {
    event.preventDefault();
    setOver(null);
    setDragging(null);
    const teacherId = event.dataTransfer.getData(dragTeacherType);
    if (teacherId) {
      assignTeacherToCell(teacherId, targetDate, targetTime);
      return;
    }
    const slotId = event.dataTransfer.getData(dragSlotType);
    if (slotId) {
      const source = weekActiveItems.find((i) => i.id === slotId);
      if (source) moveOrSwapSlot(source, targetDate, targetTime);
    }
  }

  function handleCellDragOver(event: DragEvent, key: string) {
    if (saving) return;
    if (event.dataTransfer.types.includes(dragTeacherType) || event.dataTransfer.types.includes(dragSlotType)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = event.dataTransfer.types.includes(dragSlotType) ? "move" : "copy";
      if (over !== key) setOver(key);
    }
  }

  const changePeriod = (by: number) => {
    setPicked(null);
    if (view === "week") setDate(shift(date, 7 * by));
    else setDate(`${nextMonth(month, by)}-01`);
  };
  const canLeaveDraft = () => !dirty || window.confirm("Tienes cambios sin guardar. ¿Quieres descartarlos?");
  const reset = () => {
    if (!canLeaveDraft()) return;
    drafts.current.clear();
    rateDrafts.current = [];
    setDefaultPeople(week?.beds ?? 6);
    setScenario(null);
    setDirty(false);
    setDialog(null);
    setPicked(null);
    refresh();
  };
  const openScenario = ({ edits, rates = [], defaultPeople: savedPeople, ...saved }: PayrollScenario) => {
    if (!canLeaveDraft()) return;
    drafts.current = new Map(Object.entries(edits));
    rateDrafts.current = rates;
    setDefaultPeople(savedPeople ?? week?.beds ?? 6);
    setScenario(saved);
    setDirty(false);
    setDate(saved.date);
    setView(saved.view);
    setDialog(null);
    setPicked(null);
    refresh();
  };

  const tapTeacher = (id: string) => setPicked((cur) => (cur?.kind === "teacher" && cur.id === id ? null : { kind: "teacher", id }));

  function renderSlotCard(item: Item, compact = false) {
    const teacher = (item.teacherId && names.get(item.teacherId)) || "Sin maestra";
    const bg = (item.teacherId && teacherColor.get(item.teacherId)) || "#e8d5c0";
    const isPicked = picked?.kind === "slot" && picked.item.id === item.id;
    const isChanged = !!item.changed;
    return <button
      type="button"
      key={item.id}
      disabled={saving}
      draggable={!saving}
      className={`projection-slot${isChanged ? " changed" : ""}${isPicked ? " picked" : ""}${compact ? " compact" : ""}`}
      style={{ backgroundColor: bg }}
      aria-label={`Editar ${item.name}, ${teacher}, ${ampm(item.time)}, ${longDay(item.date)}, ${mxn(item.cents)}`}
      onClick={(event) => {
        event.stopPropagation();
        if (picked?.kind === "teacher") {
          assignTeacherToCell(picked.id, item.date, item.time);
        } else if (picked?.kind === "slot" && picked.item.id !== item.id) {
          moveOrSwapSlot(picked.item, item.date, item.time);
        } else {
          setRateEditor(null);
          setEditor({ date: item.date, time: item.time, item });
        }
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData(dragSlotType, item.id);
        event.dataTransfer.effectAllowed = "move";
        setDragging("slot");
      }}
      onDragEnd={() => { setDragging(null); setOver(null); }}
    >
      <strong className="projection-slot-teacher" title={teacher}>{teacher}</strong>
      <span className="projection-slot-row">
        <span className="projection-slot-pay">{mxn(item.cents)}</span>
        <span className={`projection-slot-people${item.peopleCustom ? " custom" : ""}`}>{item.people}p</span>
      </span>
      <span className="projection-slot-kind" title={item.name}>{item.name}</span>
    </button>;
  }

  function renderTimeline(day: Day) {
    const dayHours = [...new Set([...hours, ...day.items.filter((i) => i.teacherId !== null).map((i) => i.time)])].sort();
    return <ol className="projection-timeline" aria-label={`Horario del ${longDay(day.date)}`}>
      {dayHours.map((h, idx) => {
        const prev = dayHours[idx - 1];
        const gap = prev ? hourNum(h) - hourNum(prev) > 1 : false;
        const slot = day.items.find((i) => i.teacherId !== null && i.time === h);
        const key = `m|${day.date}|${h}`;
        const armed = !!picked && !(slot && picked.kind === "slot" && picked.item.id === slot.id);
        return <li key={h} className={`projection-timeline-row${gap ? " projection-hour-gap" : ""}${over === key ? " over" : ""}`}
          onDragOver={(e) => handleCellDragOver(e, key)}
          onDragLeave={() => setOver((o) => (o === key ? null : o))}
          onDrop={(e) => handleCellDrop(e, day.date, h)}>
          <span className="projection-timeline-hour">{ampm(h)}</span>
          <div className="projection-timeline-cell">
            {slot ? renderSlotCard(slot) : (
              <button type="button" className={`projection-cell-add mobile${armed ? " armed" : ""}`}
                disabled={saving || !activeTeachers.length}
                aria-label={`Agregar clase el ${longDay(day.date)} a las ${ampm(h)}`}
                onClick={() => {
                  if (picked?.kind === "teacher") assignTeacherToCell(picked.id, day.date, h);
                  else if (picked?.kind === "slot") moveOrSwapSlot(picked.item, day.date, h);
                  else setEditor({ date: day.date, time: h });
                }}>
                <Plus aria-hidden />
                <span>{picked?.kind === "teacher" ? `Asignar a ${names.get(picked.id) ?? "maestra"}` : picked?.kind === "slot" ? "Mover clase aquí" : "Hora libre · agregar"}</span>
              </button>
            )}
          </div>
        </li>;
      })}
    </ol>;
  }

  const beds = week?.beds ?? 6;
  const isCurrentPeriod = view === "week" ? start === monday(today) : month === today.slice(0, 7);

  return <main className="work projection">
    <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
    <div className="page-head">
      <div>
        <h1>Simular nómina</h1>
        <p className="muted">Juega libremente con el horario, las maestras y sus tarifas para calcular cuánto pagarías — sin modificar la agenda real ni los pagos.</p>
      </div>
      <div className="projection-actions">
        <button type="button" className="secondary projection-library-open" disabled={saving} onClick={() => setDialog("library")}>Escenarios guardados</button>
        <button type="button" className="primary" disabled={loading || saving || !week} onClick={() => setDialog("save")}>Guardar escenario</button>
      </div>
    </div>

    {scenario || dirty || hasSimChanges ? <div className="projection-active-scenario">
      {scenario ? <strong>{scenario.name}</strong> : null}
      {dirty ? <span className="tag">Cambios sin guardar</span> : null}
      {editCount > 0 ? <span className="tag">{plural(editCount, "cambio de horario", "cambios de horario")}</span> : null}
      {rateCount > 0 ? <span className="tag">{plural(rateCount, "tarifa simulada", "tarifas simuladas")}</span> : null}
      <button type="button" className="link" disabled={loading || saving} onClick={reset}>Restablecer simulación</button>
    </div> : null}

    {!editor && !rateEditor && error ? <p role="alert" className="error">{error}</p> : null}
    {!loading && skipped ? <p role="status" className="muted">{plural(skipped, "cambio guardado ya no aplica", "cambios guardados ya no aplican")} a la agenda de este mes.</p> : null}

    <div className="projection-toolbar">
      <div className="seg kind" role="group" aria-label="Vista del calendario">
        <button type="button" className={view === "week" ? "on" : ""} aria-pressed={view === "week"} onClick={() => setView("week")}>Vista semanal</button>
        <button type="button" className={view === "month" ? "on" : ""} aria-pressed={view === "month"} onClick={() => setView("month")}>Vista mensual</button>
      </div>
      <div className="projection-nav">
        <button type="button" className="icon-btn" aria-label={view === "week" ? "Semana anterior" : "Mes anterior"} disabled={saving || loading} onClick={() => changePeriod(-1)}><ChevronLeft aria-hidden /></button>
        <strong>{view === "week" ? `${shortDay(start)} – ${shortDay(shift(start, 6))}` : monthLabel(month)}</strong>
        <button type="button" className="icon-btn" aria-label={view === "week" ? "Semana siguiente" : "Mes siguiente"} disabled={saving || loading} onClick={() => changePeriod(1)}><ChevronRight aria-hidden /></button>
        {!isCurrentPeriod ? <button type="button" className="secondary projection-today-btn" disabled={saving || loading} onClick={() => setDate(today)}>Hoy</button> : null}
      </div>
      <label className="projection-people-control">
        <span className="tag">Asistencia simulada</span>
        <select aria-label="Asistencia simulada por clase" disabled={saving} value={defaultPeople} onChange={(e) => { setDefaultPeople(Number(e.target.value)); setDirty(true); }}>
          {Array.from({ length: beds + 1 }, (_, i) => beds - i).map((n) => (
            <option key={n} value={n}>
              {n === beds ? `${n} personas (clase llena)` : n === 0 ? "0 personas (vacía)" : plural(n, "persona", "personas")}
            </option>
          ))}
        </select>
      </label>
    </div>

    {loading ? <Loading /> : week && pickedDay ? <>
      <div className="projection-summary" aria-live="polite" aria-busy={saving}>
        <ProjectionTotal
          label="Semana simulada"
          meta={`${plural(weekClassCount, "clase", "clases")} · ${defaultPeople === beds ? "clase llena" : plural(defaultPeople, "persona", "personas")}`}
          cents={week.totals.weekCents}
          baseline={week.baseline.weekCents}
          showDelta={hasSimChanges}
        />
        <ProjectionTotal
          label="Mes simulado"
          period={monthLabel(month)}
          meta={`${plural(sum.monthClasses, "clase", "clases")} en el mes`}
          cents={sum.monthCents}
          baseline={sum.baseline}
          showDelta={hasSimChanges}
        />
      </div>

      <div className="projection-layout">
        <section className="panel projection-calendar" aria-label="Calendario de simulación" data-dragging={dragging || undefined}>
          <div className="projection-section-head">
            <div>
              <h2>Calendario</h2>
              <p className="muted projection-cal-hint">Arrastra una maestra o una clase a cualquier día y hora, o haz clic en cualquier casilla para editar o agregar.</p>
            </div>
            <div className="projection-cal-actions">
              <button type="button" className="secondary" disabled={saving} onClick={() => setShowAllHours((v) => !v)}>
                {showAllHours ? "Horas habituales" : "Todas las horas"}
              </button>
              <button type="button" className="secondary" disabled={saving || !activeTeachers.length} onClick={() => setEditor({ date })}>
                <Plus aria-hidden /> Agregar clase
              </button>
            </div>
          </div>

          <div className="projection-board-tools">
            <div className="projection-teacher-pills" role="group" aria-label="Maestras para arrastrar o seleccionar">
              {activeTeachers.map((t) => {
                const isPicked = picked?.kind === "teacher" && picked.id === t.id;
                return <button
                  key={t.id}
                  type="button"
                  draggable={!saving}
                  className={`projection-teacher-pill${isPicked ? " picked" : ""}`}
                  style={{ backgroundColor: teacherColor.get(t.id) ?? "#e8d5c0" }}
                  aria-pressed={isPicked}
                  onClick={() => tapTeacher(t.id)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(dragTeacherType, t.id);
                    event.dataTransfer.effectAllowed = "copy";
                    setDragging("teacher");
                  }}
                  onDragEnd={() => { setDragging(null); setOver(null); }}
                >
                  <GripVertical aria-hidden />
                  <span>{t.name}</span>
                </button>;
              })}
            </div>
            <button
              type="button"
              className={`projection-bin${over === "bin" ? " over" : ""}${dragging === "slot" || picked?.kind === "slot" ? " armed" : ""}`}
              aria-label="Quitar clase de la simulación"
              onClick={() => { if (picked?.kind === "slot") removeSlot(picked.item); }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(dragSlotType)) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setOver("bin");
                }
              }}
              onDragLeave={() => setOver((o) => (o === "bin" ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                setDragging(null);
                const slotId = e.dataTransfer.getData(dragSlotType);
                const source = weekActiveItems.find((i) => i.id === slotId);
                if (source) removeSlot(source);
              }}
            >
              <Trash2 aria-hidden />
              <span>Quitar</span>
            </button>
          </div>

          {picked ? <div className="projection-picked-bar" role="status">
            <span>
              {picked.kind === "teacher"
                ? `${names.get(picked.id) ?? "Maestra"} seleccionada: toca una clase para dársela o una hora libre para agregarla.`
                : `Clase de ${names.get(picked.item.teacherId ?? "") ?? "maestra"} (${ampm(picked.item.time)}) seleccionada: toca otra hora para moverla o «Quitar».`}
            </span>
            <button type="button" className="link" onClick={() => setPicked(null)}>Cancelar</button>
          </div> : null}

          {view === "month" ? <>
            <div className="projection-month">
              {weekdayLabels.map((label) => <span key={label} className="projection-weekday">{label}</span>)}
              {monthDays.map((d) => {
                const count = activeCount(d);
                const inMonth = d.date.startsWith(month);
                const dayCost = d.items.reduce((cents, item) => cents + item.cents, 0);
                return inMonth ? <button type="button" className="projection-date" key={d.date} data-has-classes={count > 0 || undefined}
                  aria-label={`${longDay(d.date)}, ${plural(count, "clase", "clases")}, ${mxn(dayCost)}`}
                  aria-pressed={d.date === date} onClick={() => setDate(d.date)}>
                  <strong>{Number(d.date.slice(-2))}</strong>
                  <span>{count ? plural(count, "clase", "clases") : "—"}</span>
                  <span className="projection-date-cost">{mxn(dayCost)}</span>
                </button> : <span className="projection-outside" aria-hidden key={d.date}>{Number(d.date.slice(-2))}</span>;
              })}
            </div>
            <div className="projection-day-detail">
              <div className="projection-day-detail-head">
                <strong>{longDay(pickedDay.date)}</strong>
                <span className="tag">{plural(activeCount(pickedDay), "clase", "clases")} · {mxn(pickedDay.items.reduce((c, i) => c + i.cents, 0))}</span>
              </div>
              {renderTimeline(pickedDay)}
            </div>
          </> : <>
            <div className="projection-mobile-cal">
              <div className="projection-day-tabs" role="group" aria-label="Día de la semana">
                {week.days.map((d, i) => {
                  const count = activeCount(d);
                  return <button type="button" className="projection-date" key={d.date} aria-label={`${longDay(d.date)}, ${plural(count, "clase", "clases")}`}
                    aria-pressed={d.date === date} onClick={() => setDate(d.date)}>
                    <span>{weekdayLabels[i]}</span>
                    <strong>{Number(d.date.slice(-2))}</strong>
                    <span className="projection-date-count">{count}</span>
                  </button>;
                })}
              </div>
              <div className="projection-day-detail-head">
                <strong>{longDay(pickedDay.date)}</strong>
                <span className="tag">{plural(activeCount(pickedDay), "clase", "clases")} · {mxn(pickedDay.items.reduce((c, i) => c + i.cents, 0))}</span>
              </div>
              {renderTimeline(pickedDay)}
            </div>

            <div className="projection-grid-wrap" tabIndex={0} role="region" aria-label="Calendario semanal por día y hora">
              <table className="projection-grid" aria-label="Clases simuladas por día y hora">
                <thead>
                  <tr>
                    <th scope="col" className="projection-corner">Hora</th>
                    {week.days.map((d, i) => {
                      const dayCost = d.items.reduce((cents, item) => cents + item.cents, 0);
                      const count = activeCount(d);
                      return <th scope="col" key={d.date} className="projection-col-day" data-today={d.date === today || undefined}>
                        <span className="projection-col-title">
                          <span>{weekdayLabels[i]} {Number(d.date.slice(-2))}</span>
                          {d.date === today ? <span className="projection-today-pill">Hoy</span> : null}
                        </span>
                        <span className="projection-col-sub">{mxn(dayCost)} · {count} cl.</span>
                      </th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {hours.map((h, idx) => {
                    const prev = hours[idx - 1];
                    const gap = prev ? hourNum(h) - hourNum(prev) > 1 : false;
                    return <tr key={h} className={gap ? "projection-hour-gap" : undefined}>
                      <th scope="row" className="projection-hour">{ampm(h)}</th>
                      {week.days.map((d) => {
                        const key = `${d.date}|${h}`;
                        const slot = d.items.find((i) => i.teacherId !== null && i.time === h);
                        const armed = !!picked && !(slot && picked.kind === "slot" && picked.item.id === slot.id);
                        return <td key={key}
                          className={`${over === key ? "over" : ""}${armed ? " armed" : ""}${d.date === today ? " today" : ""}`}
                          onDragOver={(e) => handleCellDragOver(e, key)}
                          onDragLeave={() => setOver((o) => (o === key ? null : o))}
                          onDrop={(e) => handleCellDrop(e, d.date, h)}>
                          {slot ? renderSlotCard(slot, true) : (
                            <button type="button" className="projection-cell-add"
                              disabled={saving || !activeTeachers.length}
                              aria-label={`Agregar clase el ${longDay(d.date)} a las ${ampm(h)}`}
                              onClick={() => {
                                if (picked?.kind === "teacher") assignTeacherToCell(picked.id, d.date, h);
                                else if (picked?.kind === "slot") moveOrSwapSlot(picked.item, d.date, h);
                                else setEditor({ date: d.date, time: h });
                              }}>
                              <Plus aria-hidden />
                            </button>
                          )}
                        </td>;
                      })}
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          </>}

          {removedItems.length > 0 ? <div className="projection-removed" aria-label="Clases quitadas de la simulación">
            <span className="tag">Quitadas de esta semana ({removedItems.length}):</span>
            <div className="projection-removed-list">
              {removedItems.map((item) => (
                <button key={item.id} type="button" className="secondary projection-restore-chip" disabled={saving} onClick={() => restoreRemoved(item)}>
                  <RotateCcw aria-hidden />
                  <span>{weekdayLabels[(dateAt(item.date).getUTCDay() + 6) % 7]} {ampm(item.time)} · {item.name}</span>
                </button>
              ))}
            </div>
          </div> : null}
        </section>

        <aside className="panel projection-teachers" aria-label="Maestras, tarifas y montos">
          <h2>Maestras y pago</h2>
          <p className="muted projection-drag-hint">Arrastra una maestra al calendario o ajusta su tarifa simulada.</p>
          <div className="projection-teacher-list">
            {monthTeachers.map((teacher) => {
              const wk = weeklyStats.get(teacher.id) ?? { cents: 0, classes: 0 };
              const mo = monthlyStats.get(teacher.id) ?? { cents: 0, classes: 0 };
              const bg = teacherColor.get(teacher.id) ?? "#e8d5c0";
              return (
                <div className={`projection-teacher${teacher.simulatedPay ? " simulated" : ""}`} key={teacher.id}
                  draggable={!!teacher.active && !saving}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(dragTeacherType, teacher.id);
                    event.dataTransfer.effectAllowed = "copy";
                    setDragging("teacher");
                  }}
                  onDragEnd={() => { setDragging(null); setOver(null); }}>
                  <div className="projection-teacher-head">
                    <div className="projection-teacher-name">
                      <span className="projection-swatch" style={{ backgroundColor: bg }} aria-hidden />
                      <div>
                        <strong title={teacher.name}>{teacher.name}</strong>
                        <span className="projection-teacher-scheme">{schemeLabel(teacher)}</span>
                        {teacher.simulatedPay ? <span className="tag">Tarifa simulada</span> : null}
                      </div>
                    </div>
                    {teacher.active ? (
                      <button type="button" className="secondary projection-rate-btn" disabled={saving}
                        aria-label={`Simular tarifa de ${teacher.name}`}
                        onClick={() => { setEditor(null); setRateEditor(teacher); }}>
                        <SlidersHorizontal aria-hidden />
                        <span>Pago</span>
                      </button>
                    ) : null}
                  </div>
                  <dl>
                    <div><dt>Semana ({wk.classes})</dt><dd>{mxn(wk.cents)}</dd></div>
                    <div><dt>Mes ({mo.classes})</dt><dd>{mxn(mo.cents)}</dd></div>
                  </dl>
                </div>
              );
            })}
          </div>
        </aside>
      </div>

      <p className="muted projection-note">Esta simulación parte del horario planeado actual y es independiente de las clases ya impartidas o asistencias pasadas. Nada de lo que muevas aquí cambia la agenda ni la nómina real.</p>

      {editor ? <EditClass
        key={editor.item?.id ?? `${editor.date}:${editor.time ?? ""}`}
        editor={editor}
        weekDays={week.days.map((d) => d.date)}
        teachers={activeTeachers}
        beds={beds}
        defaultPeople={defaultPeople}
        error={error}
        saving={saving}
        onClose={() => { setEditor(null); setError(null); }}
        onApply={(edit, targetDate, removeId) => applySingleEdit(edit, targetDate, removeId)}
        onMove={(item, targetDate, targetTime, teacherId, people) => {
          const updatedItem: Item = { ...item, teacherId, people: people ?? defaultPeople, peopleCustom: people !== null };
          if (item.date !== targetDate || item.time !== targetTime) {
            moveOrSwapSlot(updatedItem, targetDate, targetTime);
          } else {
            applySingleEdit(buildEditForSlot(item, { teacherId, people }), targetDate);
          }
        }}
        onRemove={(item) => removeSlot(item)}
      /> : null}

      {rateEditor ? <EditTeacherPay
        key={rateEditor.id}
        teacher={rateEditor}
        beds={beds}
        generalTiers={week.generalTiers}
        saving={saving}
        error={error}
        onClose={() => { setRateEditor(null); setError(null); }}
        onSave={(override) => {
          const next = rateDrafts.current.filter((r) => r.teacherId !== rateEditor.id);
          if (override) next.push(override);
          void commitRates(next);
        }}
      /> : null}
    </> : error ? <button type="button" className="secondary" onClick={refresh}>Reintentar</button> : null}

    {dialog === "save" ? <SavePayrollScenario
      scenario={scenario}
      draft={{ date, view, edits: Object.fromEntries(drafts.current), rates: rateDrafts.current, defaultPeople }}
      onClose={() => setDialog(null)}
      onSaved={(saved) => {
        setScenario(saved);
        setDirty(false);
        setDialog(null);
        toast("Guardamos el escenario");
      }}
    /> : null}
    {dialog === "library" ? <PayrollScenarioLibrary
      currentId={scenario?.id}
      onOpen={openScenario}
      onNew={reset}
      onCompare={() => setDialog("compare")}
      onClose={() => setDialog(null)}
    /> : null}
    {dialog === "compare" ? <ComparePayrollScenarios
      month={month}
      start={start}
      weeks={monthWeeks}
      weekLabel={`${shortDay(start)} al ${shortDay(shift(start, 6))}`}
      monthLabel={monthLabel(month)}
      defaultPeople={defaultPeople}
      currentId={scenario?.id}
      onClose={() => setDialog(null)}
    /> : null}
  </main>;
}

function buildEditForSlot(item: Item, patch: { teacherId?: string | null; people?: number | null }): Edit {
  const teacherId = patch.teacherId !== undefined ? patch.teacherId : item.teacherId;
  const people = patch.people !== undefined ? patch.people : (item.peopleCustom ? item.people : null);
  if (item.id.startsWith("extra:")) {
    return { id: item.id, teacherId, people, date: item.date, time: item.time };
  }
  const moved = item.movedFrom && (item.movedFrom.date !== item.date || item.movedFrom.time !== item.time);
  return {
    id: item.id,
    teacherId,
    people,
    ...(moved ? { date: item.date, time: item.time } : {}),
  };
}

function ProjectionTotal({ label, period, meta, cents, baseline, showDelta }: {
  label: string; period?: string; meta: string; cents: number; baseline: number; showDelta: boolean;
}) {
  const difference = cents - baseline;
  return <div className="kpi">
    <span className="tag">{label}{period ? ` · ${period}` : ""}</span>
    <strong>{mxn(cents)}</strong>
    <span className="muted">{meta}</span>
    {showDelta ? (
      <span className={`projection-delta${difference > 0 ? " up" : difference < 0 ? " down" : ""}`}>
        {difference === 0 ? "Igual que el horario actual" : `${difference > 0 ? "+" : "−"}${mxn(Math.abs(difference))} frente al horario actual`}
      </span>
    ) : null}
  </div>;
}

function EditClass({ editor, weekDays, teachers, beds, defaultPeople, saving, error, onClose, onApply, onMove, onRemove }: {
  editor: Editor;
  weekDays: string[];
  teachers: ProjectionTeacher[];
  beds: number;
  defaultPeople: number;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onApply: (edit: Edit, date: string, removeId?: string) => void;
  onMove: (item: Item, targetDate: string, targetTime: string, teacherId: string, people: number | null) => void;
  onRemove: (item: Item) => void;
}) {
  const { item } = editor;
  const [targetDate, setTargetDate] = useState(item?.date ?? editor.date);
  const [time, setTime] = useState(item?.time ?? editor.time ?? "08:00");
  const [teacher, setTeacher] = useState(item?.teacherId ?? teachers[0]?.id ?? "");
  const [peopleMode, setPeopleMode] = useState<string>(item?.peopleCustom ? String(item.people) : "default");

  const resolvedPeople = peopleMode === "default" ? null : Number(peopleMode);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!teacher) return;
    if (item) {
      onMove(item, targetDate, time, teacher, resolvedPeople);
    } else {
      onApply({ id: `extra:${targetDate}:${time}`, teacherId: teacher, people: resolvedPeople, date: targetDate, time }, targetDate);
    }
  };

  return <Modal title={item ? "Editar clase de la simulación" : "Agregar clase simulada"} onClose={onClose}>
    <p className="muted">{item ? `${item.name} · ${longDay(item.date)} · ${ampm(item.time)}` : `Nueva clase en ${longDay(targetDate)}`}</p>
    <form className="projection-form" onSubmit={submit}>
      <div className="projection-form-row">
        <label>
          <span className="tag" id="projection-day-label">Día</span>
          <select aria-labelledby="projection-day-label" value={targetDate} onChange={(e) => setTargetDate(e.target.value)}>
            {weekDays.map((d) => <option key={d} value={d}>{longDay(d)}</option>)}
          </select>
        </label>
        <label>
          <span className="tag">Hora</span>
          <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <label>
        <span className="tag" id="projection-teacher-label">Maestra</span>
        <select aria-labelledby="projection-teacher-label" required value={teacher} onChange={(e) => setTeacher(e.target.value)}>
          <option value="">Selecciona una maestra</option>
          {teachers.map((t) => <option key={t.id} value={t.id}>{t.name} ({schemeLabel(t)})</option>)}
        </select>
      </label>
      <label>
        <span className="tag" id="projection-attendance-label">Asistencia para esta clase</span>
        <select aria-labelledby="projection-attendance-label" value={peopleMode} onChange={(e) => setPeopleMode(e.target.value)}>
          <option value="default">Usar global ({defaultPeople === beds ? `${beds} personas · llena` : plural(defaultPeople, "persona", "personas")})</option>
          {Array.from({ length: beds + 1 }, (_, i) => beds - i).map((n) => (
            <option key={n} value={String(n)}>{plural(n, "persona", "personas")}</option>
          ))}
        </select>
      </label>
      {error ? <p role="alert" className="error">{error}</p> : null}
      <div className="head-actions">
        <button type="submit" className="primary" disabled={saving || !teacher}>{saving ? "Calculando…" : "Aplicar a la simulación"}</button>
        {item ? <button type="button" className="secondary" disabled={saving} onClick={() => onRemove(item)}>Quitar clase</button> : null}
      </div>
    </form>
  </Modal>;
}

type FormScheme = PayScheme | "unpaid";
function EditTeacherPay({ teacher, beds, generalTiers, saving, error, onClose, onSave }: {
  teacher: ProjectionTeacher;
  beds: number;
  generalTiers: PayTier[];
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (override: PayrollRateOverride | null) => void;
}) {
  const initialScheme: FormScheme = isUnpaid(teacher) ? "unpaid" : teacher.scheme;
  const [scheme, setScheme] = useState<FormScheme>(initialScheme);
  const [amount, setAmount] = useState(teacher.rateCents ? String(teacher.rateCents / 100) : "");
  const [tiers, setTiers] = useState<{ minPeople: string; rate: string }[]>(() => {
    const src = teacher.tiers.length ? teacher.tiers : (generalTiers.length ? generalTiers : [{ minPeople: 0, rateCents: 10000 }, { minPeople: 1, rateCents: 20000 }]);
    return src.map((t) => ({ minPeople: String(t.minPeople), rate: String(t.rateCents / 100) }));
  });
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    if (scheme === "unpaid") {
      onSave({ teacherId: teacher.id, scheme: "per_class_flat", rateCents: 0 });
      return;
    }
    if (scheme === "per_class_flat" || scheme === "weekly_fixed") {
      const cents = pesos(amount);
      if (cents === null || cents < 0) {
        setLocalError("Escribe un monto válido en pesos.");
        return;
      }
      onSave({ teacherId: teacher.id, scheme, rateCents: cents });
      return;
    }
    const parsed: PayTier[] = [];
    const seen = new Set<number>();
    for (const row of tiers) {
      const minPeople = Number(row.minPeople);
      const rateCents = pesos(row.rate);
      if (!Number.isInteger(minPeople) || minPeople < 0 || minPeople > beds || rateCents === null || rateCents < 0 || seen.has(minPeople)) {
        setLocalError(`Revisa los rangos de asistencia (de 0 a ${beds} personas, sin repetir, con montos válidos).`);
        return;
      }
      seen.add(minPeople);
      parsed.push({ minPeople, rateCents });
    }
    if (!seen.has(0)) {
      setLocalError("Debe existir un rango inicial desde 0 personas.");
      return;
    }
    parsed.sort((a, b) => a.minPeople - b.minPeople);
    onSave({ teacherId: teacher.id, scheme: "per_class_tiered", rateCents: null, tiers: parsed });
  };

  return <Modal title={`Simular pago · ${teacher.name}`} onClose={onClose}>
    <p className="muted">Tarifa real actual: <strong>{schemeLabel({ scheme: teacher.realScheme, rateCents: teacher.realRateCents, tiers: teacher.realTiers })}</strong>. Este cambio solo aplica dentro de la simulación.</p>
    <form className="projection-form" onSubmit={submit}>
      <label>
        <span className="tag" id="projection-scheme-label">Esquema de pago</span>
        <select aria-labelledby="projection-scheme-label" value={scheme} onChange={(e) => setScheme(e.target.value as FormScheme)}>
          <option value="per_class_tiered">Por clase, según asistencia</option>
          <option value="per_class_flat">Tarifa fija por clase</option>
          <option value="weekly_fixed">Sueldo fijo semanal</option>
          <option value="unpaid">Socia · sin pago por clase</option>
        </select>
      </label>

      {scheme === "per_class_flat" || scheme === "weekly_fixed" ? (
        <label>
          <span className="tag">{scheme === "weekly_fixed" ? "Sueldo semanal (MXN)" : "Pago por clase (MXN)"}</span>
          <input type="number" inputMode="decimal" min="0" step="any" required value={amount} placeholder="Ej. 250" onChange={(e) => setAmount(e.target.value)} />
        </label>
      ) : null}

      {scheme === "per_class_tiered" ? (
        <div className="projection-tiers">
          <span className="tag">Tarifa según asistencia</span>
          {tiers.map((row, i) => (
            <div className="projection-tier-row" key={i}>
              <label>
                <span className="small muted">Desde (personas)</span>
                <input type="number" min="0" max={beds} step="1" disabled={i === 0 && row.minPeople === "0"} value={row.minPeople}
                  onChange={(e) => setTiers((cur) => cur.map((r, idx) => idx === i ? { ...r, minPeople: e.target.value } : r))} />
              </label>
              <label>
                <span className="small muted">Pago (MXN)</span>
                <input type="number" inputMode="decimal" min="0" step="any" value={row.rate}
                  onChange={(e) => setTiers((cur) => cur.map((r, idx) => idx === i ? { ...r, rate: e.target.value } : r))} />
              </label>
              {tiers.length > 1 && !(i === 0 && row.minPeople === "0") ? (
                <button type="button" className="secondary" aria-label="Quitar rango" onClick={() => setTiers((cur) => cur.filter((_, idx) => idx !== i))}>Quitar</button>
              ) : null}
            </div>
          ))}
          {tiers.length <= beds ? (
            <button type="button" className="secondary" onClick={() => {
              const max = Math.max(...tiers.map((t) => Number(t.minPeople) || 0));
              const nextMin = Math.min(beds, max + 1);
              setTiers((cur) => [...cur, { minPeople: String(nextMin), rate: cur[cur.length - 1]?.rate ?? "250" }]);
            }}>
              <Plus aria-hidden /> Agregar rango
            </button>
          ) : null}
        </div>
      ) : null}

      {localError || error ? <p role="alert" className="error">{localError ?? error}</p> : null}
      <div className="head-actions">
        <button type="submit" className="primary" disabled={saving}>{saving ? "Calculando…" : "Aplicar tarifa simulada"}</button>
        {teacher.simulatedPay ? <button type="button" className="secondary" disabled={saving} onClick={() => onSave(null)}>Restaurar tarifa real</button> : null}
      </div>
    </form>
  </Modal>;
}
