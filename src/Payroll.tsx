import { useCallback, useEffect, useState } from "react";
import { api, errorText, mxn, pesos, studioBeds, type User } from "./api";
import { TeacherTools } from "./Finance";
import { Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";
import { clock } from "./time";

// "Pagar maestras": the weekly board. Teachers are paid at the end of each week
// (Mon–Sun). Every active teacher shows what each day generated, what is still
// to come, and the week's total; one tap pays the week the way she was paid
// last time, with "Deshacer". It also holds the teacher tools (record a class,
// add a teacher, attendance rates); the month view is Nómina → Mes.

type Method = "transfer" | "cash";
interface Item { time: string | null; people: number | null; cancelled: boolean; payCents: number; client: string | null; recorded: boolean }
interface DayCell { date: string; classes: number; cancelled: number; people: number; cents: number; upcoming: number; unrecorded: number; items: Item[] }
interface Row {
  id: string; name: string; partner: boolean; scheme: string; perClassCents: number | null; days: DayCell[];
  weekCents: number; paidCents: number; pendingCents: number; earlierCents: number; upcoming: number;
  lastMethod: Method; lastPaidFrom: string; owedCents?: number;
}
interface Recent { id: string; teacher: string; date: string; amountCents: number; method: Method; paidFrom: string; weekStart: string | null }
interface Board { today: string; week: { start: string; end: string; days: string[] }; teachers: Row[]; recent: Recent[]; tiers: { minPeople: number; rateCents: number }[] }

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
  : r.partner ? (k.people != null ? filled(k.people) : "socia")
  : r.scheme === "weekly_fixed" ? (k.payCents ? "sueldo de la semana" : "incluida en el sueldo")
  : r.scheme === "per_class_flat" ? `${k.people != null ? `${filled(k.people)} · ` : ""}tarifa fija`
  : k.people != null ? filled(k.people) : "";
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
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
  const pay = async (rows: { row: Row; cents: number; method: Method; paidFrom: string }[], date?: string) => {
    setBusy(rows.length === 1 ? rows[0].row.id : "all");
    try {
      const { ids } = await api<{ ids: string[] }>("/admin/finance/payments/batch", {
        method: "POST",
        body: { date, weekStart: d!.week.start, payments: rows.map((r) => ({ teacherId: r.row.id, amountCents: r.cents, method: r.method, paidFrom: r.paidFrom })) },
      });
      const total = rows.reduce((n, r) => n + r.cents, 0);
      toast(rows.length === 1 ? `Pagado a ${rows[0].row.name}: ${mxn(total)} · ${METHOD[rows[0].method]}` : `${rows.length} pagos registrados: ${mxn(total)}`, "ok", { label: "Deshacer", run: undo(ids) });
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
  const totals = teachers.reduce((a, t) => ({ week: a.week + t.weekCents, paid: a.paid + t.paidCents, pending: a.pending + (t.partner ? 0 : due(t)) }), { week: 0, paid: 0, pending: 0 });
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
          {d ? <p className="muted">Se paga al cierre de cada semana (lunes a domingo){d.tiers.length ? <> · Tabulador: {tierText(d.tiers)}</> : null}</p> : null}
        </div>
        {d ? (
          <div className="day-pick">
            <button className="icon-btn" aria-label="Semana anterior" onClick={() => setWeek(shift(d.week.start, -7))}>‹</button>
            <strong>{isCurrent ? "Esta semana · " : ""}{short(d.week.start)} – {short(d.week.end)}</strong>
            <button className="icon-btn" aria-label="Semana siguiente" disabled={isCurrent} onClick={() => setWeek(shift(d.week.start, 7))}>›</button>
          </div>
        ) : null}
      </div>
      <TeacherTools onSaved={load} />
      {!d ? <Loading /> : (
        <>
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Generado en la semana</span><strong>{mxn(totals.week)}</strong><span className="muted">{teachers.reduce((n, t) => n + t.days.reduce((m, x) => m + x.classes, 0), 0)} clases</span></div>
            <div className="kpi"><span className="tag">Pagado</span><strong>{mxn(totals.paid)}</strong></div>
            <div className={totals.pending ? "kpi due" : "kpi"}><span className="tag">Por pagar</span><strong>{mxn(totals.pending)}</strong>
              {payable.length > 1 ? <button className="primary small" disabled={!!busy} onClick={() => setAll(true)}>Pagar a todas</button> : null}
            </div>
          </div>

          <div className="filters pay-filters">
            <input type="search" placeholder="Buscar maestra" aria-label="Buscar maestra" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="pay-filter-row">
              <div className="chips" role="radiogroup" aria-label="Ordenar por">
                <span className="tag">Ordenar</span>
                {SORTS.map((x) => <button key={x.key} role="radio" aria-checked={sort === x.key} className={sort === x.key ? "chip on" : "chip"} onClick={() => pickSort(x.key)}>{x.label}</button>)}
              </div>
              <div className="chips" role="radiogroup" aria-label="Mostrar">
                <span className="tag">Mostrar</span>
                {SHOW.map((x) => <button key={x.key} role="radio" aria-checked={show === x.key} className={show === x.key ? "chip on" : "chip"} onClick={() => setShow(x.key)}>{x.label}</button>)}
              </div>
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
                          {x.items.map((k, i) => (
                            <li key={i} className={k.recorded ? "" : "pending"}>
                              <span>{hour(k.time)}{k.client ? <span className="client-tag on">{k.client}</span> : null}</span>
                              <span className="muted">{k.recorded ? why(r, k) : x.date >= d.today ? "por dar" : "sin registrar"}</span>
                              <span>{k.recorded ? mxn(k.payCents) : "—"}</span>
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
                      Semana {mxn(r.weekCents)}{r.paidCents ? ` · pagado ${mxn(r.paidCents)}` : ""} · <strong className={r.pendingCents ? "due-text" : "ok-text"}>{r.pendingCents ? `por pagar ${mxn(r.pendingCents)}` : r.weekCents ? "pagada ✓" : "sin clases"}</strong>
                      {r.earlierCents ? <span className="due-text"> · debe {mxn(r.earlierCents)} de semanas anteriores</span> : null}
                    </p>
                    {due(r) > 0 ? (
                      <div className="pay-actions">
                        <div className="seg compact" role="radiogroup" aria-label={`Forma de pago para ${r.name}`}>
                          {(["transfer", "cash"] as const).map((m) => (
                            <button key={m} role="radio" aria-checked={methodOf(r) === m} className={methodOf(r) === m ? "on" : ""} onClick={() => setMethod({ ...method, [r.id]: m })}>{METHOD[m]}</button>
                          ))}
                        </div>
                        <button className="link small" onClick={() => setOther(r)}>Otro monto</button>
                        <button className="primary pay-btn" disabled={!!busy} onClick={() => pay([{ row: r, cents: due(r), method: methodOf(r), paidFrom: r.lastPaidFrom }])}>
                          {busy === r.id ? "Registrando…" : `${r.earlierCents ? "Pagar todo" : "Pagar semana"} · ${mxn(due(r))}`}
                        </button>
                      </div>
                    ) : null}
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
                    <strong>{p.teacher}</strong> · {mxn(p.amountCents)} · {METHOD[p.method]} · {day(p.date)}{p.weekStart ? ` · semana del ${short(p.weekStart)}` : ""}{p.paidFrom !== "SLOU" ? ` · de ${p.paidFrom}` : ""}{" "}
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
          <p className="muted hint">Semana del {short(d.week.start)} al {short(d.week.end)}, con fecha de hoy. La forma de pago de cada una se cambia en su tarjeta.</p>
          <button className="primary big" disabled={!!busy} onClick={() => { setAll(false); pay(payable.map((r) => ({ row: r, cents: due(r), method: methodOf(r), paidFrom: r.lastPaidFrom }))); }}>Registrar {payable.length} pagos · {mxn(totals.pending)}</button>
        </Modal>
      ) : null}

      {other && d ? <OtherAmount row={other} method={methodOf(other)} today={d.today} onClose={() => setOther(null)} onPay={(cents, m, paidFrom, date) => { setOther(null); pay([{ row: other, cents, method: m, paidFrom }], date); }} /> : null}
    </main>
  );
}

// Partial payment, another day or another account.
function OtherAmount({ row, method, today, onClose, onPay }: { row: Row; method: Method; today: string; onClose: () => void; onPay: (cents: number, m: Method, paidFrom: string, date: string) => void }) {
  const [f, setF] = useState({ amount: "", method, paidFrom: row.lastPaidFrom, date: today });
  const cents = pesos(f.amount || "0");
  return (
    <Modal title={`Pago a ${row.name}`} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={(e) => { e.preventDefault(); if (cents > 0) onPay(cents, f.method, f.paidFrom.trim() || "SLOU", f.date); }}>
        <label><span className="tag">Monto <span className="muted">· semana {mxn(row.pendingCents)}{row.earlierCents ? ` + ${mxn(row.earlierCents)} anterior` : ""}</span></span><input className="amount-input" required autoFocus inputMode="decimal" placeholder="$0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <div className="seg kind" role="radiogroup" aria-label="Forma de pago">
          {(["transfer", "cash"] as const).map((x) => <button key={x} type="button" role="radio" aria-checked={f.method === x} className={f.method === x ? "on" : ""} onClick={() => setF({ ...f, method: x })}>{METHOD[x]}</button>)}
        </div>
        <div className="form-row">
          <label><span className="tag">Día</span><input type="date" required max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label><span className="tag">Salió de</span><input required value={f.paidFrom} onChange={(e) => setF({ ...f, paidFrom: e.target.value })} /></label>
        </div>
        <button type="submit" className="primary big" disabled={!(cents > 0)}>{cents > 0 ? `Registrar ${mxn(cents)}` : "Escribe el monto"}</button>
      </form>
    </Modal>
  );
}
