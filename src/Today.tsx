import { useCallback, useEffect, useState } from "react";
import { api, errorText, itemsSummary, mxn, PAYMENT_LABEL, timeOf, type Sale, type User } from "./api";
import { Empty, Loading, staffNav, useToast, WorkBar } from "./ui";

interface DayClose {
  date: string;
  sales: Sale[];
  totals: { cashCents: number; cardCents: number; totalCents: number; salesCount: number; voidedCount: number; smoothies: number; merch: number };
}

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Day close: what should be in the cash drawer, and every sale of the day.
export default function Today({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const isAdmin = user.role === "admin";
  const [date, setDate] = useState(todayLocal);
  const [data, setData] = useState<DayClose | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(() => {
    setError(null);
    api<DayClose>(`/staff/sales${isAdmin && date !== todayLocal() ? `?date=${date}` : ""}`)
      .then(setData)
      .catch((e) => setError(errorText(e)));
  }, [date, isAdmin]);
  useEffect(load, [load]);

  const doVoid = async (id: string) => {
    try {
      await api(`/staff/sales/${id}/void`, { method: "POST", body: { reason } });
      toast("Venta cancelada. Se revirtieron sellos e inventario.");
      setVoiding(null);
      setReason("");
      load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const t = data?.totals;
  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Recepción"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Corte del día</h1>
        {isAdmin ? <input type="date" aria-label="Fecha" value={date} max={todayLocal()} onChange={(e) => e.target.value && setDate(e.target.value)} /> : <span className="muted">{new Date().toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}</span>}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!data && !error ? <Loading /> : null}
      {t ? (
        <div className="kpis">
          <div className="kpi feature"><span className="tag">Efectivo en caja</span><strong>{mxn(t.cashCents)}</strong><span className="muted">Debe coincidir con el cajón</span></div>
          <div className="kpi"><span className="tag">Tarjeta</span><strong>{mxn(t.cardCents)}</strong><span className="muted">Compara con la terminal</span></div>
          <div className="kpi"><span className="tag">Total vendido</span><strong>{mxn(t.totalCents)}</strong><span className="muted">{t.salesCount} ventas{t.voidedCount ? ` · ${t.voidedCount} canceladas` : ""}</span></div>
          <div className="kpi"><span className="tag">Smoothies</span><strong>{t.smoothies}</strong><span className="muted">{t.merch} artículos</span></div>
        </div>
      ) : null}
      {data && data.sales.length === 0 ? <Empty title="Sin ventas este día">Las ventas aparecen aquí en cuanto se registran en Nueva venta.</Empty> : null}
      {data && data.sales.length > 0 ? (
        <ul className="sales-list">
          {data.sales.map((s) => (
            <li key={s.id} className={s.voidedAt ? "sale voided" : "sale"}>
              <span className="sale-time">{timeOf(s.createdAt)}</span>
              <span className="sale-main">
                <strong>{itemsSummary(s.items)}</strong>
                <span className="muted">{s.customerName || "Sin tarjeta"} · {s.staffName}{s.voidedAt ? ` · Cancelada: ${s.voidReason}` : ""}</span>
              </span>
              <span className={`chip pay-${s.paymentMethod}`}>{PAYMENT_LABEL[s.paymentMethod]}</span>
              <span className="sale-total">{mxn(s.totalCents)}</span>
              {!s.voidedAt ? (
                voiding === s.id ? (
                  <form className="void-form" onSubmit={(e) => { e.preventDefault(); doVoid(s.id); }}>
                    <input autoFocus required placeholder="Motivo de la cancelación" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button type="submit" className="danger-btn">Cancelar venta</button>
                    <button type="button" className="link" onClick={() => setVoiding(null)}>No</button>
                  </form>
                ) : (
                  <button className="link small" onClick={() => { setVoiding(s.id); setReason(""); }}>Cancelar</button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}
