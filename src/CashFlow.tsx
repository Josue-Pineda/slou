import { useState } from "react";
import { api, errorText, mxn } from "./api";
import { Empty, Loading, useToast } from "./ui";
import { useLoad, monthName, dayLabel } from "./Finance";

// Resumen → Flujo de caja: the money by the day it arrived or left, in the
// studio's cycle (worker/cashflow.ts). The month's sheet says what a calendar
// month earned; this says what was in the bank to pay the bills, and when.

type Payment = { key: string; label: string; kind: "platform" | "other"; period: string; on: string; cents: number };
type Sale = { key: string; label: string; grossCents: number; feeCents: number; netCents: number };
type Flow = {
  month: string; cycleDay: number; from: string; to: string;
  income: { payments: Payment[]; sales: Sale[]; total: number };
  expenses: { teachers: { name: string; cents: number }[]; spent: { id: string; kind: string; category: string; concept: string; period: string; spentOn: string; cents: number }[]; total: number };
  result: number;
  undated: { income: { id: string; name: string; period: string; cents: number }[]; expenses: { id: string; kind: string; concept: string; period: string; cents: number }[] };
  missingRates: string[];
};

const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" }).replace(".", "");
const monthShort = (m: string) => monthName(m, { month: "long" });
const prevMonth = (m: string) => { const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

export function CashFlow({ month }: { month: string }) {
  const { data: d, error, reload } = useLoad<Flow>(`/admin/finance/cashflow?month=${month}`);
  const [editing, setEditing] = useState(false);
  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  const platformIn = d.income.payments.filter((p) => p.kind === "platform").reduce((n, p) => n + p.cents, 0);
  const teachersOut = d.expenses.teachers.reduce((n, t) => n + t.cents, 0);
  const byCategory = [...d.expenses.spent.reduce((m, e) => m.set(e.category, (m.get(e.category) ?? 0) + e.cents), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const undated = d.undated.income.length + d.undated.expenses.length;
  const today = new Date().toLocaleDateString("en-CA");
  const notYet = today < d.from;
  return (
    <>
      <div className="kpis">
        <div className={d.result >= 0 ? "kpi feature" : "kpi feature negative"}>
          <span className="tag">Flujo del ciclo</span>
          <strong>{mxn(d.result)}</strong>
          <span className="muted">Del {dayLabel(d.from)} al {dayLabel(d.to)}</span>
        </div>
        <div className="kpi"><span className="tag">Entró</span><strong>{mxn(d.income.total)}</strong><span className="muted">{mxn(platformIn)} de plataformas</span></div>
        <div className="kpi"><span className="tag">Salió</span><strong>{mxn(d.expenses.total)}</strong><span className="muted">{mxn(teachersOut)} en maestras</span></div>
      </div>

      {notYet ? <p className="muted">El ciclo de {monthShort(month)} empieza el {dayLabel(d.from)}. El que está en curso es el de <a href={`/admin/finanzas?vista=flujo&mes=${prevMonth(month)}`}>{monthShort(prevMonth(month))}</a>.</p> : null}
      <section className="panel statement">
        <h2>Flujo de caja · {short(d.from)} al {short(d.to)}</h2>
        <p className="muted">
          Lo que entró y salió del banco en el ciclo, por el día en que pasó. Cada pago de plataforma dice qué mes paga.{" "}
          {editing ? null : <button type="button" className="link" onClick={() => setEditing(true)}>El ciclo empieza el día {d.cycleDay}</button>}
        </p>
        {editing ? <CycleDayForm day={d.cycleDay} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} /> : null}
        <div className="statement-scroll" role="region" aria-label="Flujo de caja" tabIndex={0}><table className="data statement-table">
          <tbody>
            <tr className="group"><th colSpan={2}>Pagos de plataformas</th></tr>
            {d.income.payments.filter((p) => p.kind === "platform").map((p) => (
              <tr key={p.key} className="indent"><td>{p.label}<span className="muted"> · {short(p.on)} · paga {monthShort(p.period)}</span></td><td className="num">{mxn(p.cents)}</td></tr>
            ))}
            {!platformIn ? <tr className="indent"><td className="muted">Ningún pago llegó en el ciclo</td><td className="num">{mxn(0)}</td></tr> : null}
            <tr className="group"><th colSpan={2}>Ventas (neto de comisiones)</th></tr>
            {d.income.sales.map((s) => (
              <tr key={s.key} className="indent"><td>{s.label}{s.feeCents ? <span className="muted"> · {mxn(s.grossCents)} menos {mxn(s.feeCents)} de comisiones</span> : null}</td><td className="num">{mxn(s.netCents)}</td></tr>
            ))}
            {!d.income.sales.length ? <tr className="indent"><td className="muted">Sin ventas</td><td className="num">{mxn(0)}</td></tr> : null}
            {d.income.payments.filter((p) => p.kind === "other").map((p) => (
              <tr key={p.key} className="indent"><td>{p.label}<span className="muted"> · {short(p.on)}</span></td><td className="num">{mxn(p.cents)}</td></tr>
            ))}
            <tr className="subtotal"><td>Entró</td><td className="num">{mxn(d.income.total)}</td></tr>

            <tr className="group"><th colSpan={2}>Salidas</th></tr>
            {teachersOut ? <tr className="indent"><td>Maestras<span className="muted"> · {d.expenses.teachers.length} {d.expenses.teachers.length === 1 ? "maestra" : "maestras"}</span></td><td className="num">{mxn(-teachersOut)}</td></tr> : null}
            {byCategory.map(([cat, cents]) => <tr key={cat} className="indent"><td>{cat}</td><td className="num">{mxn(-cents)}</td></tr>)}
            {!d.expenses.total ? <tr className="indent"><td className="muted">Sin salidas con fecha</td><td className="num">{mxn(0)}</td></tr> : null}
            <tr className="subtotal"><td>Salió</td><td className="num">{mxn(-d.expenses.total)}</td></tr>
            <tr className={d.result >= 0 ? "bottom-line" : "bottom-line negative"}><td>Flujo del ciclo</td><td className="num">{mxn(d.result)}</td></tr>
          </tbody>
        </table></div>
        {d.missingRates.includes("stripe") ? <p className="muted hint">Falta la tarifa de Stripe: las ventas en línea aún no descuentan su comisión.</p> : null}
      </section>

      {undated ? (
        <section className="panel">
          <h2>Sin fecha</h2>
          <p className="muted">Estos registros no dicen qué día llegó o salió el dinero, así que no cuentan en el flujo. Agrégales la fecha desde «Corregir» en el Resumen.</p>
          <ul className="recent-list">
            {d.undated.income.map((r) => (
              <li key={r.id} className="recent-row">
                <div className="recent-row-top">
                  <div className="recent-row-who"><strong>{r.name}</strong><span className="muted small-note">Ingreso · paga {monthShort(r.period)}</span></div>
                  <strong className="num recent-amount">{mxn(r.cents)}</strong>
                </div>
              </li>
            ))}
            {d.undated.expenses.map((r) => (
              <li key={r.id} className="recent-row">
                <div className="recent-row-top">
                  <div className="recent-row-who"><strong>{r.concept}</strong><span className="muted small-note">Gasto · {monthShort(r.period)}</span></div>
                  <strong className="num recent-amount">{mxn(r.cents)}</strong>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!d.income.total && !d.expenses.total && !undated ? <Empty title="Sin movimientos en el ciclo" /> : null}
    </>
  );
}

function CycleDayForm({ day, onCancel, onSaved }: { day: number; onCancel: () => void; onSaved: () => void }) {
  const [v, setV] = useState(String(day));
  const toast = useToast();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/admin/finance/cashflow/cycle-day", { method: "PUT", body: { day: Number(v) } }); toast("Ciclo actualizado"); onSaved(); }
    catch (err) { toast(errorText(err), "error"); }
  };
  return (
    <form className="correct-form" onSubmit={submit}>
      <label>Día en que empieza cada ciclo (1 a 28)<input type="number" min={1} max={28} required value={v} onChange={(e) => setV(e.target.value)} /></label>
      <p className="muted small">Con 18, el ciclo de octubre va del 18 de octubre al 17 de noviembre y junta los pagos de octubre de todas las plataformas. Con 1, cada ciclo es el mes de calendario.</p>
      <div className="head-actions"><button type="submit" className="primary small">Guardar</button><button type="button" className="link small" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}
