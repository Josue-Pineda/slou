import { useCallback, useEffect, useState } from "react";
import { api, errorText, mxn, pesos, type User } from "./api";
import { Empty, Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";

// "Pagar maestras": the screen admin opens on payday. Everyone owed is on one
// list with the amount ready; one tap pays it the way she was paid last time,
// with "Deshacer" in the toast. The unpaid classes are one tap away to check.

type Method = "transfer" | "cash";
interface Unpaid { date: string; time: string | null; people: number | null; cancelled: number; payCents: number; partialCents: number | null }
interface Row { id: string; name: string; owedCents: number; lastMethod: Method; lastPaidFrom: string; lastPaidOn: string | null; unpaid: Unpaid[] }
interface Recent { id: string; teacher: string; date: string; amountCents: number; method: Method; paidFrom: string }
interface Payroll { today: string; teachers: Row[]; recent: Recent[] }

const METHOD: Record<Method, string> = { transfer: "Transferencia", cash: "Efectivo" };
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
const hour = (t: string | null) => (t ? `${Number(t.slice(0, 2)) % 12 || 12}${Number(t.slice(0, 2)) < 12 ? " am" : " pm"}` : "");

export default function PayrollPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Payroll | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [method, setMethod] = useState<Record<string, Method>>({}); // per-teacher override for this visit
  const [open, setOpen] = useState<string | null>(null);
  const [other, setOther] = useState<Row | null>(null);
  const [all, setAll] = useState(false);

  const load = useCallback(() => {
    api<Payroll>("/admin/finance/payroll").then(setD).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);
  useRefreshOnReturn(load);

  const methodOf = (r: Row) => method[r.id] ?? r.lastMethod;
  const undo = (ids: string[]) => () => api("/admin/finance/payments/void-batch", { method: "POST", body: { ids } }).then(load).catch((e) => toast(errorText(e), "error"));

  const pay = async (rows: { row: Row; cents: number; method: Method; paidFrom: string }[], date?: string) => {
    setBusy(rows.length === 1 ? rows[0].row.id : "all");
    try {
      const { ids } = await api<{ ids: string[] }>("/admin/finance/payments/batch", {
        method: "POST",
        body: { date, payments: rows.map((r) => ({ teacherId: r.row.id, amountCents: r.cents, method: r.method, paidFrom: r.paidFrom })) },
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

  const owing = (d?.teachers.filter((t) => t.owedCents > 0) ?? []).sort((a, b) => b.owedCents - a.owedCents);
  const upToDate = d?.teachers.filter((t) => t.owedCents <= 0) ?? [];
  const total = owing.reduce((n, t) => n + t.owedCents, 0);

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Pagar maestras</h1>
          {d ? <p className="muted">{owing.length ? `Por pagar ${mxn(total)} · ${owing.length} ${owing.length === 1 ? "maestra" : "maestras"}` : "Todas al corriente"}</p> : null}
        </div>
        {owing.length > 1 ? <button className="primary" disabled={!!busy} onClick={() => setAll(true)}>Pagar a todas · {mxn(total)}</button> : null}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!d && !error ? <Loading /> : null}

      {d && !owing.length ? <Empty title="✓ Nadie tiene pagos pendientes">Cuando se registren clases, aquí aparece cuánto se le debe a cada maestra.</Empty> : null}

      <div className="pay-list">
        {owing.map((r) => {
          const m = methodOf(r);
          const classes = r.unpaid.length;
          return (
            <article key={r.id} className="panel pay-row">
              <div className="pay-main">
                <div className="pay-who">
                  <h2>{r.name}</h2>
                  <button className="link small" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                    {classes} {classes === 1 ? "clase" : "clases"} sin pagar{classes ? ` · desde ${day(r.unpaid[0].date)}` : ""} {open === r.id ? "▴" : "▾"}
                  </button>
                </div>
                <strong className="pay-amount">{mxn(r.owedCents)}</strong>
              </div>
              {open === r.id ? (
                <ul className="pay-classes">
                  {r.unpaid.map((k, i) => (
                    <li key={i}><span>{day(k.date)} {hour(k.time)}</span><span className="muted">{k.cancelled ? "cancelada" : k.people != null ? `${k.people} ${k.people === 1 ? "persona" : "personas"}` : ""}</span><span>{mxn(k.partialCents ?? k.payCents)}{k.partialCents ? <span className="muted"> (resto)</span> : null}</span></li>
                  ))}
                </ul>
              ) : null}
              <div className="pay-actions">
                <div className="seg compact" role="radiogroup" aria-label={`Forma de pago para ${r.name}`}>
                  {(["transfer", "cash"] as const).map((x) => (
                    <button key={x} role="radio" aria-checked={m === x} className={m === x ? "on" : ""} onClick={() => setMethod({ ...method, [r.id]: x })}>{METHOD[x]}</button>
                  ))}
                </div>
                <button className="link small" onClick={() => setOther(r)}>Otro monto</button>
                <button className="primary pay-btn" disabled={!!busy} onClick={() => pay([{ row: r, cents: r.owedCents, method: m, paidFrom: r.lastPaidFrom }])}>
                  {busy === r.id ? "Registrando…" : `Pagar ${mxn(r.owedCents)}`}
                </button>
              </div>
              <p className="muted small-note">Sale de {r.lastPaidFrom}{r.lastPaidOn ? ` · último pago ${day(r.lastPaidOn)}` : ""}</p>
            </article>
          );
        })}
      </div>

      {upToDate.length ? (
        <p className="muted up-to-date">✓ Al corriente: {upToDate.map((t) => `${t.name}${t.lastPaidOn ? ` (${day(t.lastPaidOn)})` : ""}`).join(", ")}</p>
      ) : null}

      {d?.recent.length ? (
        <section className="panel">
          <div className="chart-head"><h2>Últimos pagos</h2><a className="link" href="/admin/finanzas/maestras">Ver todo en Finanzas</a></div>
          <ul className="changes">
            {d.recent.map((p) => (
              <li key={p.id}>
                <strong>{p.teacher}</strong> · {mxn(p.amountCents)} · {METHOD[p.method]} · {day(p.date)}{p.paidFrom !== "SLOU" ? ` · de ${p.paidFrom}` : ""}{" "}
                <button className="link" onClick={() => api(`/admin/finance/payments/${p.id}/void`, { method: "POST" }).then(() => { toast(`Pago a ${p.teacher} anulado`, "ok", { label: "Deshacer", run: () => api(`/admin/finance/payments/${p.id}/restore`, { method: "POST" }).then(load) }); load(); }).catch((e) => toast(errorText(e), "error"))}>Anular</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {all && d ? (
        <Modal title={`Pagar a ${owing.length} maestras`} onClose={() => setAll(false)}>
          <ul className="pay-confirm">
            {owing.map((r) => <li key={r.id}><span>{r.name}</span><span className="muted">{METHOD[methodOf(r)]}</span><strong>{mxn(r.owedCents)}</strong></li>)}
            <li className="total"><span>Total</span><span /><strong>{mxn(total)}</strong></li>
          </ul>
          <p className="muted hint">Se registran con fecha de hoy. La forma de pago de cada una se cambia en su tarjeta.</p>
          <button className="primary big" disabled={!!busy} onClick={() => { setAll(false); pay(owing.map((r) => ({ row: r, cents: r.owedCents, method: methodOf(r), paidFrom: r.lastPaidFrom }))); }}>Registrar {owing.length} pagos · {mxn(total)}</button>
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
        <label><span className="tag">Monto <span className="muted">· debe {mxn(row.owedCents)}</span></span><input className="amount-input" required autoFocus inputMode="decimal" placeholder="$0" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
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
