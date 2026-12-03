import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, mxn, pesos, studioBeds, type User } from "./api";
import { TeacherTools } from "./Finance";
import { X, ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import { Loading, Modal, SearchField, staffNav, useRefreshOnReturn, useToast, VoidButton, WorkBar } from "./ui";
import { clock } from "./time";

// "Pagar maestras": the weekly board. Each teacher is paid on her own last class
// day of the week (Mon–Sun). By default the board surfaces teachers who are due
// immediately (overdue or finishing their week today), ordered by payment urgency
// and each teacher's last class day, with one-tap payment right at the top of the card.

type Method = "transfer" | "cash";
type PayState = "overdue" | "due_today" | "today_last" | "in_progress" | "paid" | "idle";
// kind "extra" is money owed that is not a class (a bonus, extra work); custom
// is a class paid a specific amount instead of the tiers or the flat rate.
interface Item { id: string | null; kind: "class" | "extra"; time: string | null; people: number | null; cancelled: boolean; payCents: number; custom: boolean; note: string | null; client: string | null; recorded: boolean }
interface DayCell { date: string; classes: number; cancelled: number; people: number; cents: number; upcoming: number; unrecorded: number; items: Item[] }
interface Row {
  id: string; name: string; partner: boolean; scheme: string; perClassCents: number | null; days: DayCell[];
  weekCents: number; paidCents: number; pendingCents: number; earlierCents: number; creditCents: number; upcoming: number;
  registeredWeekCents: number;
  lastClassDay?: string | null; payOn?: string; payState?: PayState; payRank?: number;
  lastMethod: Method; lastPaidFrom: string; owedCents?: number;
}
interface Recent { id: string; teacher: string; date: string; amountCents: number; method: Method; paidFrom: string; weekStart: string | null }
interface PaymentReview { id: string; paidOn: string; amountCents: number; previousTeacher: string; currentTeacherId: string; currentTeacher: string; classDate: string }
interface Board { today: string; week: { start: string; end: string; days: string[]; payOn: string }; teachers: Row[]; recent: Recent[]; reviews: PaymentReview[]; unassigned?: { id: string; date: string; time: string; name: string | null }[]; tiers: { minPeople: number; rateCents: number }[] }

const METHOD: Record<Method, string> = { transfer: "Transferencia", cash: "Efectivo" };
const hour = (t: string | null) => clock(t, "Sin hora");
const persons = (n: number) => `${n} ${n === 1 ? "persona" : "personas"}`;
// How full the class was: 6 beds in the studio.
const filled = (n: number) => `${n}/${studioBeds}${n >= studioBeds ? " · llena" : n === 0 ? " · vacía" : ""}`;
// "0 personas → $100 · 1 o más → $200"
const tierText = (tiers: Board["tiers"]) =>
  tiers.map((t, i) => {
    const next = tiers[i + 1]?.minPeople;
    const range = next === undefined ? `${t.minPeople} o más` : next - 1 === t.minPeople ? persons(t.minPeople) : `${t.minPeople} a ${next - 1}`;
    return `${range} → ${mxn(t.rateCents)}`;
  }).join(" · ");
// Why a class pays what it pays.
const why = (r: Row, k: Item) =>
  k.cancelled ? "cancelada"
  : k.custom ? `${k.people != null ? `${filled(k.people)} · ` : ""}monto especial${k.note ? ` · ${k.note}` : ""}`
  : r.partner ? (k.people != null ? filled(k.people) : "socia")
  : r.scheme === "weekly_fixed" ? (k.payCents ? "sueldo de la semana" : "incluida en el sueldo")
  : r.scheme === "per_class_flat" ? `${k.people != null ? `${filled(k.people)} · ` : ""}tarifa fija`
  : k.people != null ? filled(k.people) : "";
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
const weekdayShort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric" });
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const reviewHref = (r: PaymentReview) => `/admin/finanzas/maestras?mes=${r.paidOn.slice(0, 7)}&pago=${encodeURIComponent(r.id)}`;

const dueOf = (r: Row) => r.pendingCents + r.earlierCents;
const classesOf = (r: Row) => r.days.reduce((n, x) => n + x.classes, 0);
const isReadyNow = (r: Row) => !r.partner && dueOf(r) > 0 && (r.payState === "overdue" || r.payState === "due_today" || r.payState === "today_last");

// Default order puts teachers to pay right now first (overdue, then finishing today),
// followed by teachers still in progress sorted by their last class day of the week.
const byPayOrder = (a: Row, b: Row) => {
  const rankDiff = (a.payRank ?? 5) - (b.payRank ?? 5);
  if (rankDiff !== 0) return rankDiff;
  const rank = a.payRank ?? 5;
  if (rank === 0 || rank === 3) {
    const dayDiff = (a.lastClassDay ?? "9999-99-99").localeCompare(b.lastClassDay ?? "9999-99-99");
    if (dayDiff !== 0) return dayDiff;
  }
  const dueDiff = dueOf(b) - dueOf(a);
  if (dueDiff !== 0) return dueDiff;
  return b.weekCents - a.weekCents;
};

const SORTS: { key: string; label: string; by: (a: Row, b: Row) => number }[] = [
  { key: "pay_order", label: "Orden de pago", by: byPayOrder },
  { key: "due", label: "Más por pagar", by: (a, b) => dueOf(b) - dueOf(a) },
  { key: "amount", label: "Mayor monto", by: (a, b) => b.weekCents - a.weekCents },
  { key: "classes", label: "Más clases", by: (a, b) => classesOf(b) - classesOf(a) },
  { key: "name", label: "Nombre A–Z", by: (a, b) => a.name.localeCompare(b.name, "es") },
];
// Versioned key so browsers automatically adopt the new payment-day default order.
const remembered = () => {
  try {
    const saved = localStorage.getItem("payroll-sort-v2");
    return SORTS.some((x) => x.key === saved) ? saved! : "pay_order";
  } catch { return "pay_order"; }
};
const fold = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function payBadge(r: Row, today: string): { label: string; tone: "neg" | "urgent" | "warn" | "ok" | "idle"; note: string } {
  if (r.partner) return { label: "Socia", tone: "idle", note: "Socia · no cobra" };
  const schemeText = r.perClassCents ? `${mxn(r.perClassCents)} por clase` : r.scheme === "weekly_fixed" ? "Sueldo semanal" : "Por asistencia";
  switch (r.payState) {
    case "overdue":
      if (r.earlierCents > 0 && (!r.lastClassDay || r.lastClassDay >= today)) {
        return { label: "Pagar ya", tone: "neg", note: `Saldo anterior ${mxn(r.earlierCents)} · ${schemeText}` };
      }
      return { label: "Pagar ya", tone: "neg", note: `${r.lastClassDay ? `Último día fue ${weekdayShort(r.lastClassDay)} · ` : ""}${schemeText}` };
    case "due_today":
      return { label: "Pagar hoy", tone: "urgent", note: `Último día de clases de la semana · ${schemeText}` };
    case "today_last":
      return { label: "Último día hoy", tone: "warn", note: `Falta ${r.upcoming} ${r.upcoming === 1 ? "clase" : "clases"} hoy · ${schemeText}` };
    case "in_progress":
      return {
        label: r.lastClassDay ? `Último día ${weekdayShort(r.lastClassDay)}` : "En curso",
        tone: "idle",
        note: `${r.upcoming ? `Faltan ${r.upcoming} ${r.upcoming === 1 ? "clase" : "clases"} · ` : ""}${schemeText}`,
      };
    case "paid":
      return { label: "Pagada", tone: "ok", note: `${r.lastClassDay ? `Último día ${weekdayShort(r.lastClassDay)} · ` : ""}${schemeText}` };
    default:
      return { label: "Sin clases", tone: "idle", note: schemeText };
  }
}

function breakdownLabel(r: Row): string {
  const taught = classesOf(r);
  const extras = r.days.reduce((n, d) => n + d.items.filter((k) => k.kind === "extra").length, 0);
  const activeDays = r.days.filter((d) => d.items.length > 0);
  const parts: string[] = [];
  if (taught) parts.push(`${taught} ${taught === 1 ? "clase dada" : "clases dadas"}`);
  if (r.upcoming) parts.push(`${r.upcoming} por dar`);
  if (extras) parts.push(`${extras} ${extras === 1 ? "adicional" : "adicionales"}`);
  if (!parts.length) parts.push(`${activeDays.length} ${activeDays.length === 1 ? "día" : "días"}`);
  const span = activeDays.length === 1
    ? weekdayShort(activeDays[0].date)
    : activeDays.length > 1
      ? `${weekdayShort(activeDays[0].date)} – ${weekdayShort(activeDays[activeDays.length - 1].date)}`
      : "";
  return `Ver detalle: ${parts.join(" · ")}${span ? ` (${span})` : ""}`;
}

export default function PayrollPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [week, setWeek] = useState<string | null>(null);
  const [d, setD] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [method, setMethod] = useState<Record<string, Method>>({});
  const [other, setOther] = useState<Row | null>(null);
  const [extra, setExtra] = useState<Row | null>(null);
  const [edit, setEdit] = useState<{ row: Row; item: Item; date: string } | null>(null);
  // Optional global override for payment date; when null, each teacher uses her own last class day (r.payOn).
  const [payDate, setPayDate] = useState<string | null>(null);
  const [redate, setRedate] = useState<Recent | null>(null);
  const [allMode, setAllMode] = useState<null | "ready" | "all">(null);
  const [sort, setSort] = useState(remembered);
  // "auto" opens on teachers ready to pay today (overdue / last class day today) when any exist.
  const [show, setShow] = useState<"auto" | "ready" | "due" | "paid" | "all">("auto");
  const [q, setQ] = useState("");
  useEffect(() => { setPayDate(null); setShow("auto"); }, [week]);
  const pickSort = (k: string) => { setSort(k); try { localStorage.setItem("payroll-sort-v2", k); } catch { /* optional */ } };

  const [reloading, setReloading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(() => {
    const id = ++seq.current;
    setReloading(true);
    api<Board>(`/admin/finance/payroll${week ? `?week=${week}` : ""}`)
      .then((b) => { if (seq.current === id) { setD(b); setWeek(b.week.start); } })
      .catch((e) => { if (seq.current === id) setError(errorText(e)); })
      .finally(() => { if (seq.current === id) setReloading(false); });
  }, [week]);
  useEffect(load, [load]);
  useRefreshOnReturn(load);

  const methodOf = (r: Row) => method[r.id] ?? r.lastMethod;
  const effectivePayDate = (r: Row) => payDate ?? r.payOn ?? d?.week.payOn;
  const undo = (ids: string[]) => () => api("/admin/finance/payments/void-batch", { method: "POST", body: { ids } }).then(load).catch((e) => toast(errorText(e), "error"));
  const voidExtra = (r: Row, k: Item) =>
    api(`/admin/finance/extras/${k.id}/void`, { method: "POST" })
      .then(() => { toast(`Monto adicional de ${r.name} anulado`, "ok", { label: "Deshacer", run: () => api(`/admin/finance/extras/${k.id}/restore`, { method: "POST" }).then(load) }); load(); })
      .catch((e) => toast(errorText(e), "error"));
  const pay = async (rows: { row: Row; cents: number; method: Method; paidFrom: string; note?: string; date?: string }[], fallbackDate = payDate ?? d?.week.payOn) => {
    setBusy(rows.length === 1 ? rows[0].row.id : "all");
    try {
      const { ids } = await api<{ ids: string[] }>("/admin/finance/payments/batch", {
        method: "POST",
        body: {
          date: fallbackDate,
          weekStart: d!.week.start,
          payments: rows.map((r) => ({ teacherId: r.row.id, amountCents: r.cents, method: r.method, paidFrom: r.paidFrom, note: r.note, date: r.date ?? fallbackDate })),
        },
      });
      const total = rows.reduce((n, r) => n + r.cents, 0);
      const singleDate = rows.length === 1 ? (rows[0].date ?? fallbackDate) : fallbackDate;
      const when = rows.length === 1 && singleDate && singleDate !== d!.today ? ` · ${day(singleDate)}` : "";
      toast(rows.length === 1 ? `Pagado a ${rows[0].row.name}: ${mxn(total)} · ${METHOD[rows[0].method]}${when}` : `${rows.length} pagos registrados: ${mxn(total)}`, "ok", { label: "Deshacer", run: undo(ids) });
      load();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(null);
    }
  };

  if (error) return <main className="work"><p className="error">{error}</p></main>;
  const teachers = d?.teachers ?? [];
  const payable = teachers.filter((t) => !t.partner && dueOf(t) > 0);
  const readyList = teachers.filter(isReadyNow);
  const paidList = teachers.filter((t) => !t.partner && (t.weekCents > 0 || t.registeredWeekCents > 0) && dueOf(t) === 0);
  const totals = teachers.reduce((a, t) => ({ week: a.week + t.weekCents, paid: a.paid + t.registeredWeekCents, pending: a.pending + (t.partner ? 0 : dueOf(t)) }), { week: 0, paid: 0, pending: 0 });
  const readyTotal = readyList.reduce((n, t) => n + dueOf(t), 0);

  const activeFilter: "ready" | "due" | "paid" | "all" = show === "auto"
    ? (readyList.length > 0 ? "ready" : payable.length > 0 ? "due" : "all")
    : show;
  const order = SORTS.find((x) => x.key === sort) ?? SORTS[0];
  const shown = teachers
    .filter((t) => !q.trim() || fold(t.name).includes(fold(q.trim())))
    .filter((t) =>
      activeFilter === "all" ? true
      : activeFilter === "ready" ? isReadyNow(t)
      : activeFilter === "due" ? !t.partner && dueOf(t) > 0
      : !t.partner && (t.weekCents > 0 || t.registeredWeekCents > 0) && dueOf(t) === 0,
    )
    .sort((a, b) => order.by(a, b) || a.name.localeCompare(b.name, "es"));
  const isCurrent = d ? d.week.start <= d.today && d.today <= d.week.end : false;
  const batchRows = allMode === "ready" ? readyList : payable;
  const batchTotal = batchRows.reduce((n, r) => n + dueOf(r), 0);

  const filterChips: { key: "ready" | "due" | "paid" | "all"; label: string; count: number }[] = [
    { key: "ready", label: "Para pagar hoy", count: readyList.length },
    { key: "due", label: "Por pagar", count: payable.length },
    { key: "paid", label: "Pagadas", count: paidList.length },
    { key: "all", label: "Todas", count: teachers.length },
  ];

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Nómina de la semana</h1>
          {d ? <p className="muted">Cada maestra se paga en su último día con clases de la semana (lunes a domingo).</p> : null}
        </div>
        {d ? (
          <div className="day-pick" aria-busy={reloading || undefined}>
            {!isCurrent ? <button type="button" className="ghost small jump-today-btn" onClick={() => setWeek(null)}>Esta semana</button> : null}
            <button type="button" className="icon-btn" aria-label="Semana anterior" title="Semana anterior" onClick={() => setWeek(shift(d.week.start, -7))}><ChevronLeft aria-hidden /></button>
            <strong>{isCurrent ? "Esta semana · " : ""}{short(d.week.start)} – {short(d.week.end)}</strong>
            <button type="button" className="icon-btn" aria-label="Semana siguiente" title="Semana siguiente" disabled={isCurrent} onClick={() => setWeek(shift(d.week.start, 7))}><ChevronRight aria-hidden /></button>
          </div>
        ) : null}
      </div>

      {!d ? <Loading /> : (
        <>
          {d.unassigned?.length ? <section className="panel">
            <h2>Clases sin maestra activa</h2>
            <ul className="changes">
              {d.unassigned.map((slot) => <li key={`${slot.id}-${slot.date}`}>
                <span>{day(slot.date)} · {hour(slot.time)}{slot.name ? ` · ${slot.name}` : ""}</span>{" "}
                <a className="link" href={`/staff/clases?fecha=${slot.date}&hora=${encodeURIComponent(slot.time)}`}>Abrir clase</a>
              </li>)}
            </ul>
          </section> : null}

          {d.reviews?.length ? <section className="panel" id="pagos-reasignados">
            <h2>Pagos de clases reasignadas</h2>
            <p className="muted small">Coteja estos movimientos con el banco antes de registrar otro pago por las mismas clases.</p>
            <ul className="changes">
              {d.reviews.map((r) => <li key={`${r.id}-${r.currentTeacher}`}>
                <span>{r.currentTeacher} cubrió clases de {r.previousTeacher} el {short(r.classDate)}. Figura un pago de <strong>{mxn(r.amountCents)}</strong> del {short(r.paidOn)} a {r.previousTeacher}.</span>{" "}
                <a className="link" href={reviewHref(r)}>Revisar pago</a>
              </li>)}
            </ul>
          </section> : null}

          <div className="kpis pay-kpis">
            <div className={totals.pending ? "kpi feature pay-kpi-main" : "kpi pay-kpi-main"}>
              <span className="tag">{readyList.length ? `Listas para pagar (${readyList.length})` : "Por pagar"}</span>
              <strong>{mxn(readyList.length ? readyTotal : totals.pending)}</strong>
              <span className="muted">
                {readyList.length && readyList.length < payable.length
                  ? `${mxn(totals.pending)} en total esta semana`
                  : payable.length
                    ? `${payable.length} ${payable.length === 1 ? "maestra pendiente" : "maestras pendientes"}`
                    : "Semana al corriente"}
              </span>
              {readyList.length > 1 ? (
                <button type="button" className="secondary small pay-kpi-btn" disabled={!!busy} onClick={() => setAllMode("ready")}>Pagar listas hoy ({readyList.length})</button>
              ) : payable.length > 1 ? (
                <button type="button" className="secondary small pay-kpi-btn" disabled={!!busy} onClick={() => setAllMode("all")}>Pagar a todas ({payable.length})</button>
              ) : null}
            </div>
            <div className="kpi">
              <span className="tag">Generado</span>
              <strong>{mxn(totals.week)}</strong>
              <span className="muted">{teachers.reduce((n, t) => n + classesOf(t), 0)} clases</span>
            </div>
            <div className="kpi">
              <span className="tag">Pagado</span>
              <strong>{mxn(totals.paid)}</strong>
              <span className="muted">{paidList.length} {paidList.length === 1 ? "cubierta" : "cubiertas"}</span>
            </div>
          </div>

          <div className="pay-controls">
            <div className="chips pay-filter-chips" role="radiogroup" aria-label="Mostrar maestras">
              {filterChips.map((x) => (
                <button key={x.key} type="button" role="radio" aria-checked={activeFilter === x.key} className={activeFilter === x.key ? "chip on" : "chip"} onClick={() => setShow(x.key)}>
                  {x.label} ({x.count})
                </button>
              ))}
            </div>
            <div className="pay-controls-row">
              <SearchField placeholder="Buscar maestra…" label="Buscar maestra" value={q} onChange={setQ} />
              <label className="pay-select">
                <span className="tag">Ordenar</span>
                <select value={sort} onChange={(e) => pickSort(e.target.value)}>
                  {SORTS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </select>
              </label>
              <label className="pay-date">
                <span className="tag">Día del pago{payDate ? " (fijo)" : ""}</span>
                <input type="date" required max={d.today} value={payDate ?? d.week.payOn} onChange={(e) => setPayDate(e.target.value || null)} />
              </label>
            </div>
            {payDate ? (
              <div className="pay-date-override">
                <span className="muted small">Usando fecha fija {day(payDate)} para todos los pagos rápidos.</span>
                <button type="button" className="link small" onClick={() => setPayDate(null)}>Usar el último día de cada maestra</button>
              </div>
            ) : null}
          </div>

          {shown.length === 0 ? (
            <div className="panel pay-empty">
              <p className="muted">{q.trim() ? `Ninguna maestra coincide con "${q.trim()}".` : activeFilter === "ready" ? "No hay maestras pendientes cuyo último día de clases sea hoy o anterior." : "No hay maestras en este filtro."}</p>
              {activeFilter !== "all" && !q.trim() ? (
                <button type="button" className="secondary small" onClick={() => setShow("all")}>Ver todas las maestras</button>
              ) : null}
            </div>
          ) : null}

          <div className="pay-list week-board">
            {shown.map((r) => {
              const badge = payBadge(r, d.today);
              const due = dueOf(r);
              const targetDate = effectivePayDate(r);
              const urgent = r.payState === "overdue" || r.payState === "due_today";
              const hasDays = r.days.some((x) => x.items.length > 0);
              return (
                <article key={r.id} className={`panel pay-row${urgent ? " is-urgent" : ""}`}>
                  <div className="pay-card-head">
                    <div className="pay-who">
                      <div className="pay-title-line">
                        <h2>{r.name}</h2>
                        <span className={`pay-badge ${badge.tone}`}>{badge.label}</span>
                      </div>
                      <span className="muted small-note">{badge.note}</span>
                    </div>
                    <div className="pay-card-total">
                      <span className="tag">{r.partner ? "Semana" : due > 0 ? "Por pagar" : r.weekCents ? "Pagado" : "Semana"}</span>
                      <strong className={`pay-amount${due > 0 && !r.partner ? " due-text" : ""}`}>{mxn(due > 0 && !r.partner ? due : r.weekCents)}</strong>
                    </div>
                  </div>

                  {!r.partner && due > 0 ? (
                    <div className="pay-quick">
                      <div className="pay-quick-controls">
                        <div className="seg compact pay-method-seg" role="radiogroup" aria-label={`Forma de pago para ${r.name}`}>
                          {(["transfer", "cash"] as const).map((m) => (
                            <button key={m} type="button" role="radio" aria-checked={methodOf(r) === m} className={methodOf(r) === m ? "on" : ""} onClick={() => setMethod({ ...method, [r.id]: m })}>{METHOD[m]}</button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="primary pay-btn"
                          disabled={!!busy}
                          onClick={() => pay([{ row: r, cents: due, method: methodOf(r), paidFrom: r.lastPaidFrom, date: targetDate }], targetDate)}
                        >
                          {busy === r.id ? "Registrando…" : `${r.earlierCents ? "Pagar todo" : "Pagar"} · ${mxn(due)}`}
                        </button>
                      </div>
                      <div className="pay-quick-meta">
                        <span className="muted small-note">
                          Fecha: {targetDate === d.today ? "hoy" : targetDate ? day(targetDate) : "hoy"}{r.lastPaidFrom ? ` · desde ${r.lastPaidFrom}` : ""}
                          {r.earlierCents ? ` · incluye ${mxn(r.earlierCents)} anterior` : ""}
                        </span>
                        <div className="pay-card-links">
                          {d.reviews?.some((review) => review.currentTeacherId === r.id) ? <a className="link small" href="#pagos-reasignados">Revisar pagos previos</a> : null}
                          <button type="button" className="secondary small" onClick={() => setOther(r)}>Otro monto</button>
                          <button type="button" className="secondary small" onClick={() => setExtra(r)}>Monto adicional</button>
                        </div>
                      </div>
                    </div>
                  ) : !r.partner ? (
                    <div className="pay-settled">
                      <p className="small-note">
                        Semana {mxn(r.weekCents)}{r.weekCents || r.registeredWeekCents ? ` · pagado ${mxn(r.registeredWeekCents)}` : ""}
                        {r.creditCents ? <span className="ok-text"> · {mxn(r.creditCents)} a favor</span> : null}
                      </p>
                      <div className="pay-card-links">
                        {d.reviews?.some((review) => review.currentTeacherId === r.id) ? <a className="link small" href="#pagos-reasignados">Revisar pagos previos</a> : null}
                        <button type="button" className="secondary small" onClick={() => setOther(r)}>Otro monto</button>
                        <button type="button" className="secondary small" onClick={() => setExtra(r)}>Monto adicional</button>
                      </div>
                    </div>
                  ) : null}

                  {hasDays ? (
                    <details className="pay-breakdown">
                      <summary>
                        <span>{breakdownLabel(r)}</span>
                        <ChevronDown className="pay-breakdown-chevron" aria-hidden />
                      </summary>
                      <div className="pay-days">
                        {r.days.filter((x) => x.items.length).map((x) => (
                          <div key={x.date} className={x.date === d.today ? "pay-day today" : "pay-day"}>
                            <div className="pay-day-head"><span>{x.date === d.today ? "Hoy · " : ""}{day(x.date)}</span><strong>{mxn(x.cents)}</strong></div>
                            <ul className="pay-classes">
                              {x.items.map((k, i) => k.kind === "extra" ? (
                                <li key={i} className="extra">
                                  <span>Adicional</span>
                                  <span className="muted">{k.note}</span>
                                  <span className="pay-cell">{mxn(k.payCents)}<button type="button" className="icon-btn tiny" aria-label={`Anular monto adicional de ${r.name}`} onClick={() => voidExtra(r, k)}><X aria-hidden /></button></span>
                                </li>
                              ) : (
                                <li key={i} className={k.recorded ? "" : "pending"}>
                                  <span>{hour(k.time)}{k.client ? <span className="client-tag on">{k.client}</span> : null}</span>
                                  <span className="muted">{k.recorded ? why(r, k) : x.date >= d.today ? "por dar" : "sin registrar"}</span>
                                  {k.recorded && !k.cancelled && k.id
                                    ? <span className="pay-cell"><button type="button" className="link amount-edit" aria-label={`Cambiar monto de la clase de ${hour(k.time)}`} onClick={() => setEdit({ row: r, item: k, date: x.date })}>{mxn(k.payCents)}</button></span>
                                    : <span>{k.recorded ? mxn(k.payCents) : "—"}</span>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : <p className="muted small-note">Sin clases esta semana.</p>}
                </article>
              );
            })}
          </div>

          <section className="panel pay-tools-panel">
            <div className="panel-head-row">
              <h2>Herramientas de maestras</h2>
              <a className="button" href="/admin/catalogos">Editar maestras y catálogos</a>
            </div>
            {d.tiers.length ? <p className="muted small-note">Tabla general: {tierText(d.tiers)} (puede variar por maestra).</p> : null}
            <TeacherTools onSaved={load} />
          </section>

          {d.recent.length ? (
            <section className="panel">
              <h2>Últimos pagos</h2>
              <ul className="recent-list">
                {d.recent.map((p) => (
                  <li key={p.id} className="recent-row">
                    <div className="recent-row-top">
                      <div className="recent-row-who">
                        <strong>{p.teacher}</strong>
                        <span className="muted small-note">
                          {METHOD[p.method]} · {day(p.date)}{p.weekStart ? ` · sem. ${short(p.weekStart)}` : ""} · de {p.paidFrom}
                        </span>
                      </div>
                      <strong className="num recent-amount">{mxn(p.amountCents)}</strong>
                    </div>
                    <div className="recent-row-actions">
                      <button type="button" className="secondary small" onClick={() => setRedate(p)}>Cambiar fecha</button>
                      <VoidButton ariaLabel={`Anular pago a ${p.teacher}`} onConfirm={() => api(`/admin/finance/payments/${p.id}/void`, { method: "POST" }).then(() => { toast(`Pago a ${p.teacher} anulado`, "ok", { label: "Deshacer", run: () => api(`/admin/finance/payments/${p.id}/restore`, { method: "POST" }).then(load) }); load(); }).catch((e) => toast(errorText(e), "error"))} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {allMode && d ? (
        <Modal title={allMode === "ready" ? `Pagar a ${batchRows.length} maestras listas hoy` : `Pagar la semana a ${batchRows.length} maestras`} onClose={() => setAllMode(null)}>
          {readyList.length > 0 && readyList.length < payable.length ? (
            <div className="seg compact pay-batch-seg" role="radiogroup" aria-label="A quién pagar">
              <button type="button" role="radio" aria-checked={allMode === "ready"} className={allMode === "ready" ? "on" : ""} onClick={() => setAllMode("ready")}>Listas hoy ({readyList.length})</button>
              <button type="button" role="radio" aria-checked={allMode === "all"} className={allMode === "all" ? "on" : ""} onClick={() => setAllMode("all")}>Todas por pagar ({payable.length})</button>
            </div>
          ) : null}
          <ul className="pay-confirm pay-confirm-list">
            {batchRows.map((r) => {
              const dt = effectivePayDate(r);
              return (
                <li key={r.id}>
                  <div className="pay-confirm-who">
                    <span>{r.name}</span>
                    <span className="muted small-note">{METHOD[methodOf(r)]}{dt ? ` · ${dt === d.today ? "hoy" : weekdayShort(dt)}` : ""}</span>
                  </div>
                  <strong>{mxn(dueOf(r))}</strong>
                </li>
              );
            })}
            <li className="total"><span>Total</span><strong>{mxn(batchTotal)}</strong></li>
          </ul>
          <p className="muted hint">
            Semana del {short(d.week.start)} al {short(d.week.end)}.{" "}
            {payDate ? `Todos se registrarán con fecha fija del ${day(payDate)}.` : "Cada pago toma el último día con clases de esa maestra (se puede cambiar en «Día del pago»)."}
          </p>
          <button
            type="button"
            className="primary big"
            disabled={!!busy || !batchRows.length}
            onClick={() => {
              const list = batchRows.map((r) => ({ row: r, cents: dueOf(r), method: methodOf(r), paidFrom: r.lastPaidFrom, date: effectivePayDate(r) }));
              setAllMode(null);
              pay(list, payDate ?? d.week.payOn);
            }}
          >
            Registrar {batchRows.length} pagos · {mxn(batchTotal)}
          </button>
        </Modal>
      ) : null}

      {other && d ? (
        <OtherAmount row={other} due={dueOf(other)} method={methodOf(other)} today={d.today} payOn={effectivePayDate(other) ?? d.week.payOn} onClose={() => setOther(null)}
          onPay={async (cents, m, paidFrom, date, extraConcept, note) => {
            setOther(null);
            // The difference is part of her pay: record it first so the week adds up to what was paid.
            if (extraConcept) {
              try { await api("/admin/finance/extras", { method: "POST", body: { teacherId: other.id, date, amountCents: cents - dueOf(other), concept: extraConcept } }); }
              catch (e) { toast(errorText(e), "error"); return; }
            }
            pay([{ row: other, cents, method: m, paidFrom, note, date }], date);
          }} />
      ) : null}
      {extra && d ? <ExtraAmount row={extra} today={d.today} weekEnd={d.week.end} onClose={() => setExtra(null)} onSaved={(msg) => { setExtra(null); toast(msg, "ok"); load(); }} /> : null}
      {redate && d ? <PaymentDate payment={redate} today={d.today} onClose={() => setRedate(null)} onSaved={(msg, undoIt) => { setRedate(null); toast(msg, "ok", { label: "Deshacer", run: () => undoIt().then(load).catch((e) => toast(errorText(e), "error")) }); load(); }} /> : null}
      {edit ? <ClassAmount row={edit.row} item={edit.item} date={edit.date} onClose={() => setEdit(null)} onSaved={(msg) => { setEdit(null); toast(msg, "ok"); load(); }} /> : null}
    </main>
  );
}

// A payment registered with the wrong day (it was paid days before): the day is
// corrected the way Finanzas corrects anything (/admin/finance/correct): the
// original is voided and a copy with the new day is saved, so the history stays.
// The week it settles does not change; the day is what Resumen and the cash flow use.
function PaymentDate({ payment, today, onClose, onSaved }: { payment: Recent; today: string; onClose: () => void; onSaved: (msg: string, undo: () => Promise<unknown>) => void }) {
  const [date, setDate] = useState(payment.date);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { id } = await api<{ id: string }>("/admin/finance/correct", { method: "POST", body: { table: "payments", id: payment.id, amountCents: payment.amountCents, date, note: "Fecha del pago corregida" } });
      onSaved(`Pago a ${payment.teacher} con fecha del ${day(date)}`, () =>
        api(`/admin/finance/payments/${id}/void`, { method: "POST" }).then(() => api(`/admin/finance/payments/${payment.id}/restore`, { method: "POST" })));
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <Modal title={`Fecha del pago a ${payment.teacher}`} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={submit}>
        <p className="muted">{mxn(payment.amountCents)} · {METHOD[payment.method]}{payment.weekStart ? ` · semana del ${short(payment.weekStart)}` : ""}. Registrado con fecha del {day(payment.date)}.</p>
        <label><span className="tag">Día en que se pagó</span><input type="date" required autoFocus max={today} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <p className="muted hint">Cuenta en el día que elijas: en la nómina del mes y en el flujo de caja. Sigue cubriendo la misma semana de clases.</p>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" className="primary big" disabled={!date || date === payment.date}>Guardar fecha</button>
      </form>
    </Modal>
  );
}

// Partial payment, more than she is owed, another day or another account. Paying
// more asks what the difference is: part of her pay (it is added as an extra
// amount, so the week matches what she got) or an advance that stays in her favor.
function OtherAmount({ row, due, method, today, payOn, onClose, onPay }: { row: Row; due: number; method: Method; today: string; payOn: string; onClose: () => void; onPay: (cents: number, m: Method, paidFrom: string, date: string, extraConcept: string | null, note: string) => void }) {
  const [f, setF] = useState({ amount: "", method, paidFrom: row.lastPaidFrom, date: payOn, diff: "extra" as "extra" | "advance", concept: "Ajuste de pago", note: "" });
  const cents = pesos(f.amount || "0");
  const over = cents - due;
  const ok = cents > 0 && (over <= 0 || f.diff === "advance" || !!f.concept.trim());
  return (
    <Modal title={`Pago a ${row.name}`} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={(e) => { e.preventDefault(); if (ok) onPay(cents, f.method, f.paidFrom.trim() || row.lastPaidFrom, f.date, over > 0 && f.diff === "extra" ? f.concept.trim() : null, f.note.trim()); }}>
        <label><span className="tag">Monto <span className="muted">· semana {mxn(row.pendingCents)}{row.earlierCents ? ` + ${mxn(row.earlierCents)} anterior` : ""}</span></span><input className="amount-input" required autoFocus inputMode="decimal" placeholder="$0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        {over > 0 ? (
          <fieldset className="diff-choice">
            <legend className="tag">Son {mxn(over)} más de lo que se le debe. Esa diferencia es…</legend>
            <label className="toggle"><input type="radio" name="diff" checked={f.diff === "extra"} onChange={() => setF({ ...f, diff: "extra" })} /> Parte de su pago: se suma como monto adicional</label>
            {f.diff === "extra" ? <label><span className="tag">Concepto</span><input required maxLength={80} value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label> : null}
            <label className="toggle"><input type="radio" name="diff" checked={f.diff === "advance"} onChange={() => setF({ ...f, diff: "advance" })} /> Un adelanto: queda a su favor</label>
          </fieldset>
        ) : null}
        <div className="seg kind" role="radiogroup" aria-label="Forma de pago">
          {(["transfer", "cash"] as const).map((x) => <button key={x} type="button" role="radio" aria-checked={f.method === x} className={f.method === x ? "on" : ""} onClick={() => setF({ ...f, method: x })}>{METHOD[x]}</button>)}
        </div>
        <div className="form-row">
          <label><span className="tag">Día</span><input type="date" required max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label><span className="tag">Salió de</span><input required value={f.paidFrom} onChange={(e) => setF({ ...f, paidFrom: e.target.value })} /></label>
        </div>
        <label><span className="tag">Referencia o persona que recibió el pago</span><input maxLength={160} placeholder="Opcional" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button type="submit" className="primary big" disabled={!ok}>{cents > 0 ? `Registrar ${mxn(cents)}` : "Escribe el monto"}</button>
      </form>
    </Modal>
  );
}

// Money she is owed that is not a class: a bonus, extra work. It adds to the week.
function ExtraAmount({ row, today, weekEnd, onClose, onSaved }: { row: Row; today: string; weekEnd: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState({ amount: "", concept: "", date: weekEnd < today ? weekEnd : today });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = pesos(f.amount || "0");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(cents > 0) || !f.concept.trim()) return;
    setBusy(true);
    api("/admin/finance/extras", { method: "POST", body: { teacherId: row.id, date: f.date, amountCents: cents, concept: f.concept.trim() } })
      .then(() => onSaved(`${mxn(cents)} adicionales para ${row.name}`))
      .catch((x) => { setError(errorText(x)); setBusy(false); });
  };
  return (
    <Modal title={`Monto adicional para ${row.name}`} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={submit}>
        <label><span className="tag">Monto</span><input className="amount-input" required autoFocus inputMode="decimal" placeholder="$0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <div className="form-row">
          <label><span className="tag">Concepto</span><input required maxLength={80} placeholder="Bono, trabajo extra…" value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label>
          <label><span className="tag">Día</span><input type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        </div>
        <p className="muted hint">Se suma a lo que generó en esa semana y queda por pagar. No es un gasto: el gasto es el pago que le hagas.</p>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" className="primary big" disabled={busy || !(cents > 0) || !f.concept.trim()}>{cents > 0 ? `Agregar ${mxn(cents)}` : "Escribe el monto"}</button>
      </form>
    </Modal>
  );
}

// A specific amount for a class already recorded; "Volver a la tarifa" undoes it.
function ClassAmount({ row, item, date, onClose, onSaved }: { row: Row; item: Item; date: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const [amount, setAmount] = useState(String(item.payCents / 100));
  const [note, setNote] = useState(item.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = pesos(amount || "0");
  const save = (body: { payCents?: number; reset?: boolean; note?: string }, msg: string) => {
    setBusy(true);
    api(`/admin/finance/classes/${item.id}/pay`, { method: "PATCH", body }).then(() => onSaved(msg)).catch((x) => { setError(errorText(x)); setBusy(false); });
  };
  return (
    <Modal title={`Clase de ${row.name} · ${day(date)}`} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={(e) => { e.preventDefault(); if (cents >= 0) save({ payCents: cents, note: note.trim() }, `Clase de ${hour(item.time)}: ${mxn(cents)}`); }}>
        <p className="muted">{hour(item.time)}{item.people != null ? ` · ${filled(item.people)}` : ""}</p>
        <label><span className="tag">Monto por esta clase</span><input className="amount-input" required autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label><span className="tag">Motivo</span><input maxLength={120} placeholder="Clase especial, evento, ajuste…" value={note} onChange={(e) => setNote(e.target.value)} /></label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" className="primary big" disabled={busy}>Guardar {mxn(cents)}</button>
        {item.custom ? <button type="button" className="secondary" disabled={busy} onClick={() => save({ reset: true }, "Volvió a su tarifa")}>Volver a su tarifa</button> : null}
      </form>
    </Modal>
  );
}
