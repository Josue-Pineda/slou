import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, GripVertical, Plus } from "lucide-react";
import { api, errorText, mxn, type User } from "./api";
import { clock, plural } from "./time";
import { Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";
import { ComparePayrollScenarios, PayrollScenarioLibrary, SavePayrollScenario, type PayrollScenario, type ScenarioSummary } from "./PayrollScenarios";
import type { PayrollEdit as Edit } from "../worker/payroll-projection";
import "./payroll-projection.css";

type Teacher = { id: string; name: string; active: number; scheme: string; rateCents: number | null };
type Item = { id: string; date: string; time: string | null; name: string; teacherId: string | null; people: number | null;
  cents: number; state: "planned" | "recorded" | "cancelled" | "extra"; changed?: boolean };
type Day = { date: string; items: Item[] };
type Totals = { weekCents: number; monthCents: number; recordedCents: number; monthRecordedCents: number };
type Week = { month: string; start: string; beds: number; days: Day[]; teachers: Teacher[]; baseline: Totals; totals: Totals; skipped: string[] };
type Editor = { date: string; item?: Item };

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
const weekdayLabels = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const classCount = (day: Day) => day.items.filter((i) => i.state !== "cancelled" && i.state !== "extra").length;
const schemeLabel = (t: Teacher) => t.scheme === "weekly_fixed" ? `${mxn(t.rateCents ?? 0)} por semana` :
  t.scheme === "per_class_flat" ? `${mxn(t.rateCents ?? 0)} por clase` : "Según asistencia";
const dragType = "application/x-slou-maestra";

function getWeek(month: string, week: string, edits: Edit[] = [], allowStale = false) {
  const params = new URLSearchParams({ projection: month, week });
  if (edits.length) params.set("edits", JSON.stringify(edits));
  if (allowStale && edits.length) params.set("allowStale", "1");
  return api<Week>(`/admin/finance/payroll?${params}`);
}

export default function PayrollProjection({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(studioToday);
  const [view, setView] = useState<"week" | "month">("week");
  const [data, setData] = useState<Week[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dragging, setDragging] = useState(false);
  const [reload, setReload] = useState(0);
  const [scenario, setScenario] = useState<ScenarioSummary | null>(null);
  const [dirty, setDirty] = useState(false);
  const [dialog, setDialog] = useState<"save" | "library" | "compare" | null>(null);
  const drafts = useRef(new Map<string, Edit[]>());
  const month = date.slice(0, 7);
  const start = monday(date);
  const monthWeeks = useMemo(() => weeksOf(month), [month]);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    Promise.all(monthWeeks.map((week) => getWeek(month, week, drafts.current.get(week), true)))
      .then((result) => { if (current) setData(result); })
      .catch((e) => { if (current) setError(errorText(e)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [month, monthWeeks, reload]);
  useRefreshOnReturn(() => { if (!saving && !editor && !dialog) refresh(); });

  const weeks = data[0]?.month === month ? data : [];
  const week = weeks.find((w) => w.start === start);
  const activeTeachers = (week?.teachers ?? []).filter((t) => t.active);
  const names = new Map(week?.teachers.map((t) => [t.id, t.name]));
  const monthTeachers = [...new Map(weeks.flatMap((w) => w.teachers.map((t) => [t.id, t] as const))).values()]
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  const monthDays = weeks.flatMap((w) => w.days);
  const pickedDay = week?.days.find((d) => d.date === date);
  const changes = weeks.reduce((sum, w) => sum + (drafts.current.get(w.start)?.length ?? 0), 0);
  const skipped = weeks.reduce((sum, w) => sum + w.skipped.length, 0);
  const sum = weeks.reduce((out, w) => ({
    monthCents: out.monthCents + w.totals.monthCents,
    recorded: out.recorded + w.totals.monthRecordedCents, baseline: out.baseline + w.baseline.monthCents,
  }), { monthCents: 0, recorded: 0, baseline: 0 });
  const teacherAmounts = (days: Day[]) => {
    const amounts = new Map<string, number>();
    for (const day of days) for (const item of day.items) {
      if (item.teacherId) amounts.set(item.teacherId, (amounts.get(item.teacherId) ?? 0) + item.cents);
    }
    return amounts;
  };
  const weeklyAmounts = teacherAmounts(week?.days ?? []);
  const monthlyAmounts = teacherAmounts(monthDays.filter((d) => d.date.startsWith(month)));

  async function apply(edit: Edit, day: string) {
    if (saving || loading) return;
    const key = monday(day);
    const updated = (drafts.current.get(key) ?? []).filter((x) => x.id !== edit.id);
    if (!edit.date || edit.teacherId) updated.push(edit);
    setSaving(true);
    setError(null);
    try {
      const stale = new Set(weeks.find((week) => week.start === key)?.skipped);
      stale.delete(edit.id);
      const next = await getWeek(month, key, updated.filter((entry) => !stale.has(entry.id)));
      if (updated.length) drafts.current.set(key, updated);
      else drafts.current.delete(key);
      setData((values) => values.map((value) => value.start === key ? { ...next, skipped: [...stale] } : value));
      setDirty(true);
      setEditor(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const changePeriod = (by: number) => {
    if (view === "week") setDate(shift(date, 7 * by));
    else setDate(`${nextMonth(month, by)}-01`);
  };
  const canLeaveDraft = () => !dirty || window.confirm("Tienes cambios sin guardar. ¿Quieres descartarlos?");
  const reset = () => {
    if (!canLeaveDraft()) return;
    drafts.current.clear();
    setScenario(null);
    setDirty(false);
    setDialog(null);
    refresh();
  };
  const openScenario = ({ edits, ...saved }: PayrollScenario) => {
    if (!canLeaveDraft()) return;
    drafts.current = new Map(Object.entries(edits));
    setScenario(saved);
    setDirty(false);
    setDate(saved.date);
    setView(saved.view);
    setDialog(null);
    refresh();
  };

  function dayColumn(day: Day) {
    return <section className="projection-day" key={day.date} data-selected={day.date === date ? "" : undefined} aria-label={longDay(day.date)}>
      <div className="projection-day-head">
        <strong><span className="projection-day-short">{weekdayLabels[(dateAt(day.date).getUTCDay() + 6) % 7]} {Number(day.date.slice(-2))}</span>
          <span className="projection-day-long">{longDay(day.date)}</span></strong>
        <button type="button" className="projection-add-day" aria-label={`Agregar clase el ${longDay(day.date)}`}
          disabled={saving || !activeTeachers.length} onClick={() => setEditor({ date: day.date })}><Plus aria-hidden /></button>
      </div>
      {day.items.length ? day.items.map((item) => {
        const teacher = (item.teacherId && names.get(item.teacherId)) || "Sin maestra";
        const className = `projection-slot${item.changed ? " changed" : ""}${item.state === "cancelled" ? " cancelled" : ""}`;
        const content = <>
          <span className="projection-slot-time">{item.state === "extra" ? "Adicional" : clock(item.time, "Sin hora")}</span>
          <strong>{teacher}</strong>
          <span className="projection-slot-kind">{item.name}</span>
          <span className="projection-slot-pay">{item.state === "cancelled" ? "Cancelada" : mxn(item.cents)}</span>
          {item.state === "recorded" ? <span className="projection-slot-kind">Registrada</span> : null}
        </>;
        return item.state !== "planned" ? <div className={className} key={item.id}>{content}</div> :
          <button type="button" className={className} key={item.id} disabled={saving}
            aria-label={`Editar ${item.name}, ${teacher}, ${clock(item.time)}, ${longDay(day.date)}`}
            onClick={() => setEditor({ date: day.date, item })}
            onDragOver={(event) => {
              if (!saving && event.dataTransfer.types.includes(dragType)) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }
            }}
            onDrop={(event) => {
              const teacherId = event.dataTransfer.getData(dragType);
              if (!activeTeachers.some((t) => t.id === teacherId)) return;
              event.preventDefault();
              setDragging(false);
              void apply(toEdit(item, teacherId, item.people ?? 0), day.date);
            }}>{content}</button>;
      }) : <p className="muted projection-empty">Sin clases</p>}
    </section>;
  }

  return <main className="work projection">
    <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
    <div className="page-head">
      <div><h1>Simular nómina</h1><p className="muted">Prueba cambios en el horario y compara el costo sin modificar la agenda ni los pagos.</p></div>
      <div className="projection-actions">
        <button type="button" className="secondary projection-library-open" disabled={saving} onClick={() => setDialog("library")}>Escenarios guardados</button>
        <button type="button" className="primary" disabled={loading || saving || !week} onClick={() => setDialog("save")}>Guardar escenario</button>
      </div>
    </div>
    {scenario || dirty ? <div className="projection-active-scenario">
      {scenario ? <strong>{scenario.name}</strong> : null}
      {dirty ? <span className="tag">Cambios sin guardar</span> : null}
      <button type="button" className="link" disabled={loading || saving} onClick={reset}>Restablecer simulación</button>
    </div> : null}
    {!editor && error ? <p role="alert" className="error">{error}</p> : null}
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
      </div>
    </div>
    {loading ? <Loading /> : week && pickedDay ? <>
      <div className="projection-summary" aria-live="polite" aria-busy={saving}>
        <ProjectionTotal label="Semana proyectada" cents={week.totals.weekCents} recorded={week.totals.recordedCents}
          baseline={week.baseline.weekCents} showDelta={changes > 0} />
        <ProjectionTotal label="Mes proyectado" period={monthLabel(month)} cents={sum.monthCents} recorded={sum.recorded} baseline={sum.baseline} showDelta={changes > 0} />
      </div>
      <div className="projection-layout">
        <section className="panel projection-calendar" aria-label="Calendario de nómina" data-dragging={dragging || undefined}>
          <div className="projection-section-head"><h2>Calendario</h2>
            <button type="button" className="secondary" disabled={saving || !activeTeachers.length} onClick={() => setEditor({ date })}><Plus aria-hidden /> Agregar clase</button>
          </div>
          {view === "month" ? <>
            <div className="projection-month">
              {weekdayLabels.map((label) => <span key={label} className="projection-weekday">{label}</span>)}
              {monthDays.map((d) => {
                const count = classCount(d);
                const inMonth = d.date.startsWith(month);
                return inMonth ? <button type="button" className="projection-date" key={d.date} data-has-classes={count > 0 || undefined} aria-label={`${longDay(d.date)}, ${plural(count, "clase", "clases")}`}
                  aria-pressed={d.date === date} onClick={() => setDate(d.date)}>
                  <strong>{Number(d.date.slice(-2))}</strong><span>{count ? plural(count, "clase", "clases") : "—"}</span>
                  <span className="projection-date-cost">{mxn(d.items.reduce((cents, item) => cents + item.cents, 0))}</span>
                </button> : <span className="projection-outside" aria-hidden key={d.date}>{Number(d.date.slice(-2))}</span>;
              })}
            </div>
            <div className="projection-day-detail">{dayColumn(pickedDay)}</div>
          </> : <>
            <div className="projection-day-tabs" role="group" aria-label="Día de la semana">
              {week.days.map((d, i) => <button type="button" className="projection-date" key={d.date} aria-label={longDay(d.date)}
                aria-pressed={d.date === date} onClick={() => setDate(d.date)}><span>{weekdayLabels[i]}</span><strong>{Number(d.date.slice(-2))}</strong></button>)}
            </div>
            <div className="projection-week">{week.days.map(dayColumn)}</div>
          </>}
        </section>
        <aside className="panel projection-teachers" aria-label="Maestras y montos">
          <h2>Maestras</h2>
          <p className="muted projection-drag-hint">Arrastra una ficha sobre la clase que quieres reasignar.</p>
          <div className="projection-teacher-list">
            {monthTeachers.map((teacher) => (
              <div className="projection-teacher" key={teacher.id} draggable={!!teacher.active && !saving}
                onDragStart={(event) => { event.dataTransfer.setData(dragType, teacher.id); event.dataTransfer.effectAllowed = "copy"; setDragging(true); }}
                onDragEnd={() => setDragging(false)}>
                <div className="projection-teacher-name">
                  {teacher.active ? <GripVertical aria-hidden /> : null}
                  <div><strong>{teacher.name}</strong><span className="muted">{schemeLabel(teacher)}</span></div>
                </div>
                <dl><div><dt>Semana</dt><dd>{mxn(weeklyAmounts.get(teacher.id) ?? 0)}</dd></div>
                  <div><dt>Mes</dt><dd>{mxn(monthlyAmounts.get(teacher.id) ?? 0)}</dd></div></dl>
              </div>
            ))}
          </div>
        </aside>
      </div>
      <p className="muted projection-note">Las clases registradas conservan su importe. En las demás, las reservas cuentan como asistencia estimada y puedes ajustarla en cada clase.</p>
      {editor ? <EditClass key={editor.item?.id ?? editor.date} editor={editor} teachers={activeTeachers} beds={week.beds} error={error}
        saving={saving} onClose={() => { setEditor(null); setError(null); }} onApply={apply} /> : null}
    </> : error ? <button type="button" className="secondary" onClick={refresh}>Reintentar</button> : null}
    {dialog === "save" ? <SavePayrollScenario scenario={scenario} draft={{ date, view, edits: Object.fromEntries(drafts.current) }}
      onClose={() => setDialog(null)} onSaved={(saved) => {
        setScenario(saved);
        setDirty(false);
        setDialog(null);
        toast("Guardamos el escenario");
      }} /> : null}
    {dialog === "library" ? <PayrollScenarioLibrary currentId={scenario?.id} onOpen={openScenario}
      onNew={reset} onCompare={() => setDialog("compare")} onClose={() => setDialog(null)} /> : null}
    {dialog === "compare" ? <ComparePayrollScenarios month={month} start={start} weeks={monthWeeks}
      weekLabel={`${shortDay(start)} al ${shortDay(shift(start, 6))}`} monthLabel={monthLabel(month)} currentId={scenario?.id} onClose={() => setDialog(null)} /> : null}
  </main>;
}

function ProjectionTotal({ label, period, cents, recorded, baseline, showDelta }: { label: string; period?: string; cents: number; recorded: number; baseline: number; showDelta: boolean }) {
  const difference = cents - baseline;
  return <div className="kpi">
    <span className="tag">{label}{period ? ` · ${period}` : ""}</span><strong>{mxn(cents)}</strong>
    <span className="muted">{mxn(recorded)} ya registrados</span>
    {showDelta ? <span className="projection-delta">{difference >= 0 ? "+" : "−"}{mxn(Math.abs(difference))} frente a la agenda</span> : null}
  </div>;
}

const toEdit = (item: Item, teacherId: string | null, people: number): Edit => ({
  id: item.id, teacherId, people,
  ...(item.id.startsWith("extra:") && item.time ? { date: item.date, time: item.time } : {}),
});

function EditClass({ editor, teachers, beds, saving, error, onClose, onApply }: {
  editor: Editor; teachers: Teacher[]; beds: number; saving: boolean; error: string | null; onClose: () => void;
  onApply: (edit: Edit, date: string) => void;
}) {
  const { date, item } = editor;
  const [teacher, setTeacher] = useState(item?.teacherId ?? "");
  const [people, setPeople] = useState(item?.people ?? 0);
  const [time, setTime] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (item) onApply(toEdit(item, teacher || null, people), date);
    else onApply({ id: `extra:${date}:${time}`, teacherId: teacher, people, date, time }, date);
  };
  return <Modal title={item ? "Editar clase de la simulación" : "Agregar clase"} onClose={onClose}>
    <p className="muted">{longDay(date)}{item ? ` · ${clock(item.time, "Sin hora")} · ${item.name}` : ""}</p>
    <form className="projection-form" onSubmit={submit}>
      {!item ? <label><span className="tag">Hora</span><input type="time" required value={time} onChange={(event) => setTime(event.target.value)} /></label> : null}
      <label><span className="tag" id="projection-teacher-label">Maestra</span><select aria-labelledby="projection-teacher-label" required={!item} value={teacher} onChange={(event) => setTeacher(event.target.value)}>
        <option value="">{item ? "Sin maestra" : "Selecciona una maestra"}</option>
        {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
      <label><span className="tag" id="projection-attendance-label">Asistencia estimada</span><select aria-labelledby="projection-attendance-label" value={people} onChange={(event) => setPeople(Number(event.target.value))}>
        {Array.from({ length: beds + 1 }, (_, i) => <option key={i} value={i}>{plural(i, "persona", "personas")}</option>)}
      </select></label>
      {error ? <p role="alert" className="error">{error}</p> : null}
      <div className="head-actions">
        <button type="submit" className="primary" disabled={saving}>{saving ? "Calculando…" : "Aplicar a la simulación"}</button>
        {item?.teacherId ? <button type="button" className="secondary" disabled={saving} onClick={() => onApply(toEdit(item, null, people), date)}>Quitar maestra</button> : null}
      </div>
    </form>
  </Modal>;
}
