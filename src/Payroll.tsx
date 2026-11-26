import { useCallback, useEffect, useState } from "react";
import { api, errorText, mxn, pesos, studioBeds, type User } from "./api";
import { TeacherTools } from "./Finance";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { Loading, Modal, SearchField, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";
import { clock } from "./time";

// "Pagar maestras": the weekly board. Teachers are paid at the end of each week
// (Mon–Sun). Every active teacher shows what each day generated, what is still
// to come, and the week's total; one tap pays the week the way she was paid
// last time, with "Deshacer". It also holds the teacher tools (record a class,
// add a teacher, attendance rates); the month view is Nómina → Mes.

type Method = "transfer" | "cash";
// kind "extra" is money owed that is not a class (a bonus, extra work); custom
// is a class paid a specific amount instead of the tiers or the flat rate.
interface Item { id: string | null; kind: "class" | "extra"; time: string | null; people: number | null; cancelled: boolean; payCents: number; custom: boolean; note: string | null; client: string | null; recorded: boolean }
interface DayCell { date: string; classes: number; cancelled: number; people: number; cents: number; upcoming: number; unrecorded: number; items: Item[] }
interface Row {
  id: string; name: string; partner: boolean; scheme: string; perClassCents: number | null; days: DayCell[];
  weekCents: number; paidCents: number; pendingCents: number; earlierCents: number; creditCents: number; upcoming: number;
  registeredWeekCents: number;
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
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const reviewHref = (r: PaymentReview) => `/admin/finanzas/maestras?mes=${r.paidOn.slice(0, 7)}&pago=${encodeURIComponent(r.id)}`;
// Ways to order the week's cards; the biggest pay comes first by default.
const classesOf = (r: Row) => r.days.reduce((n, x) => n + x.classes, 0);
const SORTS: { key: string; label: string; by: (a: Row, b: Row) => number }[] = [
  { key: "amount", label: "Mayor monto", by: (a, b) => b.weekCents - a.weekCents },
  { key: "due", label: "Más por pagar", by: (a, b) => (b.pendingCents + b.earlierCents) - (a.pendingCents + a.earlierCents) },
  { key: "classes", label: "Más clases", by: (a, b) => classesOf(b) - classesOf(a) },
  { key: "name", label: "Nombre A–Z", by: (a, b) => a.name.localeCompare(b.name, "es") },
];
const SHOW: { key: string; label: string }[] = [{ key: "all", label: "Todas" }, { key: "due", label: "Por pagar" }, { key: "paid", label: "Pagadas" }];
// The chosen order is kept per browser; storage can be blocked, so it is optional.
const remembered = () => { try { return localStorage.getItem("payroll-sort") ?? "amount"; } catch { return "amount"; } };
const fold = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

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
  // The day the quick payments ("Pagar semana", "Pagar a todas") are dated when changed;
  // otherwise the week's pay day from the server (its last day with classes, or today).
  const [payDate, setPayDate] = useState<string | null>(null);
  useEffect(() => setPayDate(null), [week]);
  const [redate, setRedate] = useState<Recent | null>(null);
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState(remembered);
  const [show, setShow] = useState("all");
  const [q, setQ] = useState("");
  const pickSort = (k: string) => { setSort(k); try { localStorage.setItem("payroll-sort", k); } catch { /* optional */ } };

  const load = useCallback(() => {
    api<Board>(`/admin/finance/payroll${week ? `?week=${week}` : ""}`).then((b) => { setD(b); setWeek(b.week.start); }).catch((e) => setError(errorText(e)));
  }, [week]);
  useEffect(load, [load]);
  useRefreshOnReturn(load);

  const methodOf = (r: Row) => method[r.id] ?? r.lastMethod;
  const undo = (ids: string[]) => () => api("/admin/finance/payments/void-batch", { method: "POST", body: { ids } }).then(load).catch((e) => toast(errorText(e), "error"));
  const voidExtra = (r: Row, k: Item) =>
    api(`/admin/finance/extras/${k.id}/void`, { method: "POST" })
      .then(() => { toast(`Monto adicional de ${r.name} anulado`, "ok", { label: "Deshacer", run: () => api(`/admin/finance/extras/${k.id}/restore`, { method: "POST" }).then(load) }); load(); })
      .catch((e) => toast(errorText(e), "error"));
  const pay = async (rows: { row: Row; cents: number; method: Method; paidFrom: string; note?: string }[], date = payDate ?? d?.week.payOn) => {
    setBusy(rows.length === 1 ? rows[0].row.id : "all");
    try {
      const { ids } = await api<{ ids: string[] }>("/admin/finance/payments/batch", {
        method: "POST",
        body: { date, weekStart: d!.week.start, payments: rows.map((r) => ({ teacherId: r.row.id, amountCents: r.cents, method: r.method, paidFrom: r.paidFrom, note: r.note })) },
      });
      const total = rows.reduce((n, r) => n + r.cents, 0);
      const when = date && date !== d!.today ? ` · ${day(date)}` : "";
      toast(rows.length === 1 ? `Pagado a ${rows[0].row.name}: ${mxn(total)} · ${METHOD[rows[0].method]}${when}` : `${rows.length} pagos registrados: ${mxn(total)}${when}`, "ok", { label: "Deshacer", run: undo(ids) });
      load();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(null);
    }
  };

  if (error) return <main className="work"><p className="error">{error}</p></main>;
  const teachers = d?.teachers ?? [];
  // Payments cover the oldest classes first, so "pay" settles earlier weeks too.
  const due = (t: Row) => t.pendingCents + t.earlierCents;
  const payable = teachers.filter((t) => !t.partner && due(t) > 0);
  const totals = teachers.reduce((a, t) => ({ week: a.week + t.weekCents, paid: a.paid + t.registeredWeekCents, pending: a.pending + (t.partner ? 0 : due(t)) }), { week: 0, paid: 0, pending: 0 });
  const order = SORTS.find((x) => x.key === sort) ?? SORTS[0];
  const shown = teachers
    .filter((t) => !q.trim() || fold(t.name).includes(fold(q.trim())))
    .filter((t) => show === "all" || (show === "due" ? !t.partner && due(t) > 0 : !t.partner && t.weekCents > 0 && due(t) === 0))
    .sort((a, b) => order.by(a, b) || a.name.localeCompare(b.name, "es"));
  const isCurrent = d ? d.week.start <= d.today && d.today <= d.week.end : false;

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Nómina de la semana</h1>
          {d ? <p className="muted">Se paga el último día con clases de cada semana (lunes a domingo){d.tiers.length ? <> · Tabla general: {tierText(d.tiers)} (puede variar por maestra)</> : null}</p> : null}
        </div>
        {d ? (
          <div className="day-pick">
            <button className="icon-btn" aria-label="Semana anterior" title="Semana anterior" onClick={() => setWeek(shift(d.week.start, -7))}><ChevronLeft aria-hidden /></button>
            <strong>{isCurrent ? "Esta semana · " : ""}{short(d.week.start)} – {short(d.week.end)}</strong>
            <button className="icon-btn" aria-label="Semana siguiente" title="Semana siguiente" disabled={isCurrent} onClick={() => setWeek(shift(d.week.start, 7))}><ChevronRight aria-hidden /></button>
          </div>
        ) : null}
      </div>
      <a className="ghost" href="/admin/catalogos">Editar maestras y catálogos</a>
      <TeacherTools onSaved={load} />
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
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Generado en la semana</span><strong>{mxn(totals.week)}</strong><span className="muted">{teachers.reduce((n, t) => n + t.days.reduce((m, x) => m + x.classes, 0), 0)} clases</span></div>
            <div className="kpi"><span className="tag">Pagos registrados para la semana</span><strong>{mxn(totals.paid)}</strong></div>
            <div className={totals.pending ? "kpi due" : "kpi"}><span className="tag">Por pagar</span><strong>{mxn(totals.pending)}</strong>
              {payable.length > 1 ? <button className="primary small" disabled={!!busy} onClick={() => setAll(true)}>Pagar a todas</button> : null}
            </div>
          </div>

          <div className="filters pay-filters">
            <SearchField placeholder="Buscar maestra…" label="Buscar maestra" value={q} onChange={setQ} />
            <div className="pay-filter-row">
              <div className="chips" role="radiogroup" aria-label="Ordenar por">
                <span className="tag">Ordenar</span>
                {SORTS.map((x) => <button key={x.key} role="radio" aria-checked={sort === x.key} className={sort === x.key ? "chip on" : "chip"} onClick={() => pickSort(x.key)}>{x.label}</button>)}
              </div>
              <div className="chips" role="radiogroup" aria-label="Mostrar">
                <span className="tag">Mostrar</span>
                {SHOW.map((x) => <button key={x.key} role="radio" aria-checked={show === x.key} className={show === x.key ? "chip on" : "chip"} onClick={() => setShow(x.key)}>{x.label}</button>)}
              </div>
              <label className="pay-date">
                <span className="tag">Día del pago</span>
                <input type="date" required max={d.today} value={payDate ?? d.week.payOn} onChange={(e) => setPayDate(e.target.value && e.target.value !== d.week.payOn ? e.target.value : null)} />
              </label>
            </div>
          </div>
          {shown.length === 0 ? <p className="muted">{q.trim() ? `Ninguna maestra coincide con "${q.trim()}".` : "No hay maestras en este filtro."}</p> : null}
          <div className="pay-list week-board">
            {shown.map((r) => (
              <article key={r.id} className="panel pay-row">
                <div className="pay-main">
                  <div className="pay-who">
                    <h2>{r.name}</h2>
                    <span className="muted small-note">{r.partner ? "Socia · no cobra" : r.perClassCents ? `${mxn(r.perClassCents)} por clase, sin importar cuántas vayan` : r.scheme === "weekly_fixed" ? "Sueldo semanal" : "Por asistencia (tabulador)"}{r.upcoming ? ` · ${r.upcoming} por dar` : ""}</span>
                  </div>
                  <strong className="pay-amount">{mxn(r.weekCents)}</strong>
                </div>
                {r.days.some((x) => x.items.length) ? (
                  <div className="pay-days">
                    {r.days.filter((x) => x.items.length).map((x) => (
                      <div key={x.date} className={x.date === d.today ? "pay-day today" : "pay-day"}>
                        <div className="pay-day-head"><span>{x.date === d.today ? "Hoy · " : ""}{day(x.date)}</span><strong>{mxn(x.cents)}</strong></div>
                        <ul className="pay-classes">
                          {x.items.map((k, i) => k.kind === "extra" ? (
                            <li key={i} className="extra">
                              <span>Adicional</span>
                              <span className="muted">{k.note}</span>
                              <span className="pay-cell">{mxn(k.payCents)}<button className="icon-btn tiny" aria-label={`Anular monto adicional de ${r.name}`} onClick={() => voidExtra(r, k)}><X aria-hidden /></button></span>
                            </li>
                          ) : (
                            <li key={i} className={k.recorded ? "" : "pending"}>
                              <span>{hour(k.time)}{k.client ? <span className="client-tag on">{k.client}</span> : null}</span>
                              <span className="muted">{k.recorded ? why(r, k) : x.date >= d.today ? "por dar" : "sin registrar"}</span>
                              {k.recorded && !k.cancelled && k.id
                                ? <span className="pay-cell"><button className="link amount-edit" aria-label={`Cambiar monto de la clase de ${hour(k.time)}`} onClick={() => setEdit({ row: r, item: k, date: x.date })}>{mxn(k.payCents)}</button></span>
                                : <span>{k.recorded ? mxn(k.payCents) : "—"}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : <p className="muted small-note">Sin clases esta semana.</p>}
                {r.partner ? null : (
                  <div className="pay-foot">
                    <p className="small-note">
                      Semana {mxn(r.weekCents)}{r.weekCents || r.registeredWeekCents ? ` · pagos registrados ${mxn(r.registeredWeekCents)}` : ""} · <strong className={r.pendingCents ? "due-text" : "ok-text"}>{r.pendingCents ? `por pagar ${mxn(r.pendingCents)}` : r.weekCents ? "cubierta" : "sin clases"}</strong>
                      {r.earlierCents ? <span className="due-text"> · debe {mxn(r.earlierCents)} de semanas anteriores</span> : null}
                      {r.creditCents ? <span className="ok-text"> · {mxn(r.creditCents)} de saldo a favor acumulado</span> : null}
                    </p>
                    <div className="pay-actions">
                      {d.reviews?.some((review) => review.currentTeacherId === r.id) ? <a className="link small" href="#pagos-reasignados">Revisar pagos previos</a> : null}
                      <button className="link small" onClick={() => setExtra(r)}>Monto adicional</button>
                      <button className="link small" onClick={() => setOther(r)}>Otro monto</button>
                      {due(r) > 0 ? (
                        <>
                          <div className="seg compact" role="radiogroup" aria-label={`Forma de pago para ${r.name}`}>
                            {(["transfer", "cash"] as const).map((m) => (
                              <button key={m} role="radio" aria-checked={methodOf(r) === m} className={methodOf(r) === m ? "on" : ""} onClick={() => setMethod({ ...method, [r.id]: m })}>{METHOD[m]}</button>
                            ))}
                          </div>
                          <button className="primary pay-btn" disabled={!!busy} onClick={() => pay([{ row: r, cents: due(r), method: methodOf(r), paidFrom: r.lastPaidFrom }])}>
                            {busy === r.id ? "Registrando…" : `${r.earlierCents ? "Pagar todo" : "Pagar semana"} · ${mxn(due(r))}`}
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>

          {d.recent.length ? (
            <section className="panel">
              <h2>Últimos pagos</h2>
              <ul className="changes">
                {d.recent.map((p) => (
                  <li key={p.id}>
                    <strong>{p.teacher}</strong> · {mxn(p.amountCents)} · {METHOD[p.method]} · {day(p.date)}{p.weekStart ? ` · semana del ${short(p.weekStart)}` : ""}{` · de ${p.paidFrom}`}{" "}
                    <button className="link" onClick={() => setRedate(p)}>Cambiar fecha</button>{" "}
                    <button className="link" onClick={() => api(`/admin/finance/payments/${p.id}/void`, { method: "POST" }).then(() => { toast(`Pago a ${p.teacher} anulado`, "ok", { label: "Deshacer", run: () => api(`/admin/finance/payments/${p.id}/restore`, { method: "POST" }).then(load) }); load(); }).catch((e) => toast(errorText(e), "error"))}>Anular</button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {all && d ? (
        <Modal title={`Pagar la semana a ${payable.length} maestras`} onClose={() => setAll(false)}>
          <ul className="pay-confirm">
            {payable.map((r) => <li key={r.id}><span>{r.name}</span><span className="muted">{METHOD[methodOf(r)]}</span><strong>{mxn(due(r))}</strong></li>)}
            <li className="total"><span>Total</span><span /><strong>{mxn(totals.pending)}</strong></li>
          </ul>
          <p className="muted hint">Semana del {short(d.week.start)} al {short(d.week.end)}, con fecha {(payDate ?? d.week.payOn) === d.today ? "de hoy" : `del ${day(payDate ?? d.week.payOn)}`}{payDate || d.week.payOn === d.today ? "" : ", el último día con clases de la semana"} (se cambia en «Día del pago»). La forma de pago de cada una se cambia en su tarjeta.</p>
          <button className="primary big" disabled={!!busy} onClick={() => { setAll(false); pay(payable.map((r) => ({ row: r, cents: due(r), method: methodOf(r), paidFrom: r.lastPaidFrom }))); }}>Registrar {payable.length} pagos · {mxn(totals.pending)}</button>
        </Modal>
      ) : null}

      {other && d ? (
        <OtherAmount row={other} due={due(other)} method={methodOf(other)} today={d.today} payOn={payDate ?? d.week.payOn} onClose={() => setOther(null)}
          onPay={async (cents, m, paidFrom, date, extraConcept, note) => {
            setOther(null);
            // The difference is part of her pay: record it first so the week adds up to what was paid.
            if (extraConcept) {
              try { await api("/admin/finance/extras", { method: "POST", body: { teacherId: other.id, date, amountCents: cents - due(other), concept: extraConcept } }); }
              catch (e) { toast(errorText(e), "error"); return; }
            }
            pay([{ row: other, cents, method: m, paidFrom, note }], date);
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
  const [f, setF] = useState({ amount: String(item.payCents / 100), note: item.custom ? item.note ?? "" : "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cents = pesos(f.amount || "0");
  const save = (payCents: number | null) => {
    setBusy(true);
    api<{ payCents: number }>(`/admin/finance/classes/${item.id}/pay`, { method: "POST", body: { payCents, note: f.note.trim() || undefined } })
      .then((r) => onSaved(`Clase de ${row.name} · ${mxn(r.payCents)}`))
      .catch((x) => { setError(errorText(x)); setBusy(false); });
  };
  return (
    <Modal title={`Monto de la clase · ${row.name}`} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={(e) => { e.preventDefault(); if (f.amount.trim() !== "") save(cents); }}>
        <p className="muted">{day(date)} · {hour(item.time)}{item.people != null ? ` · ${filled(item.people)}` : ""}</p>
        <label><span className="tag">Le paga</span><input className="amount-input" required autoFocus inputMode="decimal" placeholder="$0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label><span className="tag">Motivo <span className="muted">· opcional</span></span><input maxLength={200} placeholder="Clase privada, cubrió a otra maestra…" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" className="primary big" disabled={busy || f.amount.trim() === ""}>Guardar {mxn(cents)}</button>
        {item.custom && row.scheme !== "weekly_fixed" ? <button type="button" className="ghost" disabled={busy} onClick={() => save(null)}>Volver a la tarifa</button> : null}
      </form>
    </Modal>
  );
}
