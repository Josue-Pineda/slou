import { useCallback, useEffect, useState } from "react";
import { api, ApiError, dateOf, errorText, itemsSummary, mxn, PAYMENT_LABEL, timeOf, type Sale, type User } from "./api";
import { ConfirmModal, Empty, Loading, Modal, staffNav, useToast, WorkBar } from "./ui";
import { plural } from "./time";

interface DayClose {
  date: string;
  sales: Sale[];
  totals: { cashCents: number; cardCents: number; onlineCents?: number; totalCents: number; salesCount: number; voidedCount: number; smoothies: number; merch: number; drinks: number };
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
  const [editing, setEditing] = useState<Sale | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [confirmUsedRefund, setConfirmUsedRefund] = useState<string | null>(null);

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
      toast("Venta cancelada. Se revirtió el inventario.");
      setVoiding(null);
      setReason("");
      load();
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  // Paid online: the money goes back through Stripe, then the sale is voided.
  const doRefund = async (id: string, confirmUsed = false) => {
    try {
      const r = await api<{ packageKept: boolean }>(`/admin/sales/${id}/refund`, { method: "POST", body: { reason, confirmUsed } });
      toast(r.packageKept ? "Reembolso hecho. El paquete se cerró sin clases restantes." : "Reembolso hecho. Se quitó el paquete.");
      setRefunding(null);
      setReason("");
      load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "package_already_used" && !confirmUsed) {
        setConfirmUsedRefund(id);
        return;
      }
      toast(errorText(e), "error");
    }
  };

  const t = data?.totals;
  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Tickets del día</h1>
        {isAdmin ? <input type="date" aria-label="Fecha" value={date} max={todayLocal()} onChange={(e) => e.target.value && setDate(e.target.value)} /> : <span className="muted">{new Date().toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}</span>}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!data && !error ? <Loading /> : null}
      {t ? (
        <div className="kpis">
          <div className="kpi feature"><span className="tag">Efectivo en caja</span><strong>{mxn(t.cashCents)}</strong><span className="muted">Debe coincidir con el cajón</span></div>
          <div className="kpi"><span className="tag">Tarjeta</span><strong>{mxn(t.cardCents)}</strong><span className="muted">Compara con la terminal</span></div>
          {t.onlineCents ? <div className="kpi"><span className="tag">En línea</span><strong>{mxn(t.onlineCents)}</strong><span className="muted">Pagado con Stripe · no entra al corte</span></div> : null}
          <div className="kpi"><span className="tag">Total vendido</span><strong>{mxn(t.totalCents)}</strong><span className="muted">{plural(t.salesCount, "venta", "ventas")}{t.voidedCount ? ` · ${t.voidedCount} canceladas` : ""}</span></div>
          <div className="kpi"><span className="tag">Artículos</span><strong>{t.merch}</strong><span className="muted">{t.drinks ? `${t.drinks} paquetes y otros` : "Piezas de tienda"}{t.smoothies ? ` · ${t.smoothies} smoothies` : ""}</span></div>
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
                <span className="muted">{s.customerName || "Sin clienta"} · {s.staffName}{s.voidedAt ? ` · Cancelada: ${s.voidReason}` : ""}</span>
              </span>
              <span className={`chip pay-${s.paymentMethod}`}>{PAYMENT_LABEL[s.paymentMethod]}</span>
              {s.edited ? <span className="chip edited" title="Corregida por administración">Editada</span> : null}
              <span className="sale-total">{mxn(s.totalCents)}</span>
              {!s.voidedAt && s.paymentMethod === "stripe" ? (
                refunding === s.id ? (
                  <form className="void-form" onSubmit={(e) => { e.preventDefault(); doRefund(s.id); }}>
                    <input autoFocus required maxLength={200} placeholder="Motivo del reembolso" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button type="submit" className="danger-btn">Reembolsar</button>
                    <button type="button" className="link" onClick={() => setRefunding(null)}>No</button>
                  </form>
                ) : isAdmin ? (
                  <span className="sale-actions">
                    <button className="link small" onClick={() => setEditing(s)}>Editar</button>
                    <button className="link small" onClick={() => { setRefunding(s.id); setVoiding(null); setReason(""); }}>Reembolsar</button>
                  </span>
                ) : null
              ) : !s.voidedAt ? (
                voiding === s.id ? (
                  <form className="void-form" onSubmit={(e) => { e.preventDefault(); doVoid(s.id); }}>
                    <input autoFocus required placeholder="Motivo de la cancelación" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button type="submit" className="danger-btn">Cancelar venta</button>
                    <button type="button" className="link" onClick={() => setVoiding(null)}>No</button>
                  </form>
                ) : (
                  <span className="sale-actions">
                    {isAdmin ? <button className="link small" onClick={() => setEditing(s)}>Editar</button> : null}
                    <button className="link small" onClick={() => { setVoiding(s.id); setReason(""); }}>Cancelar</button>
                  </span>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? (
        <EditSale
          sale={editing}
          onClose={() => setEditing(null)}
          onSaved={(newDate) => {
            setEditing(null);
            if (newDate !== date) {
              toast(`Venta movida al ${new Date(`${newDate}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}`, "ok", { label: "Ver ese día", run: () => setDate(newDate) });
            } else toast("Venta corregida");
            load();
          }}
        />
      ) : null}
      {confirmUsedRefund ? (
        <ConfirmModal
          title="Paquete ya utilizado"
          body="Ya tomó clases con este paquete. ¿Reembolsar el pago completo de todos modos? El paquete se cierra y conserva las clases que ya tomó."
          confirmLabel="Sí, reembolsar"
          danger
          onClose={() => setConfirmUsedRefund(null)}
          onConfirm={() => {
            const id = confirmUsedRefund;
            setConfirmUsedRefund(null);
            return doRefund(id, true);
          }}
        />
      ) : null}
    </main>
  );
}

const localParts = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
};
const yesterday = () => {
  const d = new Date(Date.now() - 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

interface SaleChange { field: string; oldValue: string; newValue: string; createdAt: string; staffName: string }

// Admin correction: when the sale happened and how it was paid. Items and
// customer stay as recorded; for those, cancel and record it again.
function EditSale({ sale, onClose, onSaved }: { sale: Sale; onClose: () => void; onSaved: (date: string) => void }) {
  const toast = useToast();
  const start = localParts(sale.createdAt);
  const [f, setF] = useState({ ...start, payment: sale.paymentMethod });
  const [changes, setChanges] = useState<SaleChange[]>([]);
  useEffect(() => {
    if (sale.edited) api<{ changes: SaleChange[] }>(`/admin/sales/${sale.id}/changes`).then((r) => setChanges(r.changes)).catch(() => {});
  }, [sale]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ date: string }>(`/admin/sales/${sale.id}`, {
        method: "PATCH",
        body: { date: f.date, time: f.time, ...(sale.paymentMethod !== "free" && sale.paymentMethod !== "stripe" ? { paymentMethod: f.payment } : {}) },
      });
      onSaved(r.date);
    } catch (err) {
      toast(errorText(err), "error");
    }
  };
  const show = (c: SaleChange, v: string) => (c.field === "payment_method" ? PAYMENT_LABEL[v as Sale["paymentMethod"]] ?? v : `${dateOf(v)} ${timeOf(v)}`);
  return (
    <Modal title="Editar venta" onClose={onClose}>
      <p className="muted">{itemsSummary(sale.items)} · {mxn(sale.totalCents)} · {sale.customerName || "Sin clienta"}</p>
      <form className="product-form" onSubmit={save}>
        <div className="quick-dates">
          <button type="button" className={f.date === yesterday() ? "chip on" : "chip"} onClick={() => setF({ ...f, date: yesterday() })}>Fue ayer</button>
        </div>
        <div className="form-row">
          <label><span className="tag">Fecha</span><input type="date" required max={todayLocal()} value={f.date} onChange={(e) => e.target.value && setF({ ...f, date: e.target.value })} /></label>
          <label><span className="tag">Hora</span><input type="time" required value={f.time} onChange={(e) => e.target.value && setF({ ...f, time: e.target.value })} /></label>
        </div>
        {sale.paymentMethod !== "free" && sale.paymentMethod !== "stripe" ? (
          <div className="seg" role="radiogroup" aria-label="Método de pago">
            {(["cash", "card"] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={f.payment === m} className={f.payment === m ? "on" : ""} onClick={() => setF({ ...f, payment: m })}>{PAYMENT_LABEL[m]}</button>
            ))}
          </div>
        ) : null}
        <p className="muted hint">La venta y sus movimientos se mueven a la nueva fecha. Para cambiar productos o clienta, cancela la venta y regístrala de nuevo.</p>
        <button type="submit" className="primary" disabled={f.date === start.date && f.time === start.time && f.payment === sale.paymentMethod}>Guardar cambios</button>
      </form>
      {changes.length ? (
        <>
          <h3 className="tag section-title">Historial</h3>
          <ul className="changes">
            {changes.map((c, i) => (
              <li key={i}><strong>{c.field === "payment_method" ? "Pago" : "Fecha"}</strong>: {show(c, c.oldValue)} → {show(c, c.newValue)} <span className="muted">· {c.staffName}, {dateOf(c.createdAt)}</span></li>
            ))}
          </ul>
        </>
      ) : null}
    </Modal>
  );
}
