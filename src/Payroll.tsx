import { useCallback, useEffect, useState } from "react";
import { api, errorText, mxn, pesos, type User } from "./api";
import { Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";

// "Pagar maestras": the weekly board. Teachers are paid at the end of each week
// (Mon–Sun). Every active teacher shows what each day generated, what is still
// to come, and the week's total; one tap pays the week the way she was paid
// last time, with "Deshacer". The month view lives in Finanzas → Maestras.

type Method = "transfer" | "cash";
interface DayCell { date: string; classes: number; cancelled: number; people: number; cents: number; upcoming: number }
interface Row {
  id: string; name: string; partner: boolean; perClassCents: number | null; days: DayCell[];
  weekCents: number; paidCents: number; pendingCents: number; earlierCents: number; upcoming: number;
  lastMethod: Method; lastPaidFrom: string; owedCents?: number;
}
interface Recent { id: string; teacher: string; date: string; amountCents: number; method: Method; paidFrom: string; weekStart: string | null }
interface Board { today: string; week: { start: string; end: string; days: string[] }; teachers: Row[]; recent: Recent[] }

const METHOD: Record<Method, string> = { transfer: "Transferencia", cash: "Efectivo" };
const WD = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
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
  const isCurrent = d ? d.week.start <= d.today && d.today <= d.week.end : false;

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Pagar maestras</h1>
          {d ? <p className="muted">Se paga al cierre de cada semana (lunes a domingo)</p> : null}
        </div>
        {d ? (
          <div className="day-pick">
            <button className="icon-btn" aria-label="Semana anterior" onClick={() => setWeek(shift(d.week.start, -7))}>‹</button>
            <strong>{isCurrent ? "Esta semana · " : ""}{short(d.week.start)} – {short(d.week.end)}</strong>
            <button className="icon-btn" aria-label="Semana siguiente" disabled={isCurrent} onClick={() => setWeek(shift(d.week.start, 7))}>›</button>
          </div>
        ) : null}
      </div>
      {!d ? <Loading /> : (
        <>
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Generado en la semana</span><strong>{mxn(totals.week)}</strong><span className="muted">{teachers.reduce((n, t) => n + t.days.reduce((m, x) => m + x.classes, 0), 0)} clases</span></div>
            <div className="kpi"><span className="tag">Pagado</span><strong>{mxn(totals.paid)}</strong></div>
            <div className={totals.pending ? "kpi due" : "kpi"}><span className="tag">Por pagar</span><strong>{mxn(totals.pending)}</strong>
              {payable.length > 1 ? <button className="primary small" disabled={!!busy} onClick={() => setAll(true)}>Pagar a todas</button> : null}
            </div>
          </div>

          <div className="pay-list week-board">
            {teachers.map((r) => (
              <article key={r.id} className="panel pay-row">
                <div className="pay-main">
                  <div className="pay-who">
                    <h2>{r.name}</h2>
                    <span className="muted small-note">{r.partner ? "Socia · no cobra" : r.perClassCents ? `${mxn(r.perClassCents)} por clase` : "Por asistencia"}{r.upcoming ? ` · ${r.upcoming} por dar` : ""}</span>
                  </div>
                  <strong className="pay-amount">{mxn(r.weekCents)}</strong>
                </div>
                <div className="week-days" role="table" aria-label={`Semana de ${r.name}`}>
                  {r.days.map((x, i) => (
                    <div key={x.date} role="cell" className={`wd${x.date === d.today ? " today" : ""}${x.classes || x.cancelled ? " has" : ""}`}>
                      <span className="wd-name">{WD[i]}</span>
                      <span className="wd-cents">{x.cents ? mxn(x.cents) : x.classes ? "$0" : "—"}</span>
                      <span className="wd-sub">{x.classes ? `${x.classes} cl · ${x.people} p` : ""}{x.cancelled ? ` ${x.cancelled}✕` : ""}{x.upcoming ? <em> +{x.upcoming}</em> : null}</span>
                    </div>
                  ))}
                </div>
                {r.partner ? null : (
                  <>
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
                  </>
                )}
              </article>
            ))}
          </div>
          <p className="muted small-note">Cada día: lo que generó · clases y personas · <em>+N</em> clases que faltan por dar. El mes completo de cada maestra está en <a href="/admin/finanzas/maestras">Finanzas → Maestras</a>.</p>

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
