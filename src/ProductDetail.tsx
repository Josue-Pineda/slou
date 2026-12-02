import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, dateOf, errorText, mxn, pct, pesos, timeOf, type Config, type Product, type User } from "./api";
import { BarChart } from "./Charts";
import { Empty, Loading, staffNav, useToast, WorkBar } from "./ui";

interface Movement { id: string; qty: number; kind: "restock" | "sale" | "void" | "adjust"; note: string | null; saleId: string | null; createdAt: string; staffName: string; stockAfter: number }
interface Change { id: string; field: string; oldValue: string | null; newValue: string | null; createdAt: string; staffName: string }
interface Detail {
  product: Product;
  stats: { units7: number; units30: number; revenue30Cents: number; unitsAll: number; revenueAllCents: number; lastSaleAt: string | null; daysOfStock: number | null };
  byDay: { day: string; units: number }[];
  movements: Movement[];
  changes: Change[];
  everSold: boolean;
  soldToMembers: { units: number; customers: number };
}

const MOVE: Record<Movement["kind"], string> = { restock: "Entrada", sale: "Venta", void: "Venta cancelada", adjust: "Ajuste de conteo" };
const KIND_LABEL: Record<string, string> = { smoothie: "Smoothie", merch: "Producto de tienda", other: "Otro producto" };
const FIELD: Record<string, string> = { created: "Alta", category: "Tipo", name: "Nombre", group: "Grupo", price: "Precio", cost: "Costo", active: "Visible en ventas",
  description: "Descripción en el sitio", site_section: "Sección del sitio", buy_url: "Liga de compra" };
const SECTION: Record<string, string> = { "": "No se muestra", new: "Nuevo en SLOU", more: "Más de SLOU", club: "SLOU Club" };

// Packages on the public website (/sitio/comprar): section, text and where "Comprar" goes.
// "Se vende en línea": clients pay it themselves with Stripe Checkout.
function SitePanel({ p, onSaved }: { p: Product; onSaved: () => void }) {
  const toast = useToast();
  const [online, setOnline] = useState(true);
  useEffect(() => { api<Config>("/config").then((c) => setOnline(!!c.onlineSales)).catch(() => {}); }, []);
  const [f, setF] = useState({ section: p.siteSection ?? "", description: p.description ?? "", buyUrl: p.buyUrl ?? "", sellOnline: !!p.sellOnline });
  const dirty = f.section !== (p.siteSection ?? "") || f.description !== (p.description ?? "") || f.buyUrl !== (p.buyUrl ?? "") || f.sellOnline !== !!p.sellOnline;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/staff/catalog/${p.id}`, { method: "PATCH", body: { siteSection: f.section || null, description: f.description, buyUrl: f.buyUrl.trim() || null, sellOnline: f.sellOnline } });
      toast("Sitio web actualizado");
      onSaved();
    } catch (err) { toast(errorText(err), "error"); }
  };
  return (
    <form className="panel product-form" onSubmit={save}>
      <h2>En el sitio web</h2>
      <label><span className="tag">Sección</span>
        <select value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })}>{Object.entries(SECTION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </label>
      <label><span className="tag">¿Qué incluye? <span className="muted">· lo que lee la clienta antes de comprar</span></span>
        <textarea rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </label>
      <label className="check"><input type="checkbox" checked={f.sellOnline} onChange={(e) => setF({ ...f, sellOnline: e.target.checked })} /><span>Se vende en línea <span className="muted">· la clienta lo paga en la app o el sitio{online ? "" : " (falta conectar Stripe)"}</span></span></label>
      <label><span className="tag">Liga de compra <span className="muted">· {f.sellOnline && online ? "no se usa: se paga en línea" : "vacía = la página de compra de Fitune"}</span></span>
        <input inputMode="url" placeholder="https://" value={f.buyUrl} onChange={(e) => setF({ ...f, buyUrl: e.target.value })} />
      </label>
      <p className="muted hint">El precio y la vigencia salen de este producto. <a href="/sitio/comprar" target="_blank" rel="noopener">Ver el sitio</a></p>
      <button type="submit" className="primary" disabled={!dirty}>Guardar</button>
    </form>
  );
}
const fmtValue = (field: string, v: string | null) => {
  if (v === null) return "—";
  if (field === "price" || field === "cost") return mxn(Number(v));
  if (field === "active") return v === "1" ? "Sí" : "No";
  if (field === "category") return KIND_LABEL[v] ?? v;
  return v;
};
const stamp = (iso: string) => `${dateOf(iso)} · ${timeOf(iso)}`;

export default function ProductDetail({ id, user, onLogout }: { id: string; user: User; onLogout: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ category: string; name: string; group: string; price: string; cost: string; grantStamps?: boolean; credits?: string; days?: string } | null>(null);
  const [stock, setStock] = useState<{ kind: "restock" | "adjust"; qty: string; note: string } | null>(null);
  const [tab, setTab] = useState<"moves" | "changes">("moves");

  const load = useCallback(() => {
    api<Detail>(`/staff/catalog/${id}`).then(setD).catch((e) => setError(errorText(e)));
  }, [id]);
  useEffect(load, [load]);

  const guard = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { toast(errorText(e), "error"); }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit || !d) return;
    guard(async () => {
      const r = await api<{ stampsGranted?: number }>(`/staff/catalog/${id}`, {
        method: "PATCH",
        body: {
          ...(edit.category !== d.product.category ? { category: edit.category, grantStamps: edit.grantStamps !== false } : {}),
          name: edit.name,
          group: edit.category === "smoothie" ? undefined : edit.group || null,
          priceCents: pesos(edit.price),
          costCents: edit.cost.trim() ? pesos(edit.cost) : null,
          ...(d.product.package ? { package: { credits: edit.credits?.trim() ? Number(edit.credits) : null, days: Number(edit.days) } } : {}),
        },
      });
      toast(r.stampsGranted ? `Cambios guardados · ${r.stampsGranted} ${r.stampsGranted === 1 ? "sello entregado" : "sellos entregados"} a quienes lo compraron` : "Cambios guardados");
      setEdit(null);
      load();
    });
  };

  const toggle = () =>
    guard(async () => {
      if (!d) return;
      await api(`/staff/catalog/${id}`, { method: "PATCH", body: { active: !d.product.active } });
      toast(d.product.active ? "Ya no aparece en Nueva venta" : "Vuelve a aparecer en Nueva venta");
      load();
    });

  const saveStock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stock) return;
    guard(async () => {
      const qty = Number(stock.qty);
      await api(`/staff/catalog/${id}/stock`, {
        method: "POST",
        body: { movementId: crypto.randomUUID(), kind: stock.kind, qty: stock.kind === "restock" ? Math.abs(qty) : qty, note: stock.note },
      });
      toast(stock.kind === "restock" ? "Entrada registrada" : "Conteo ajustado");
      setStock(null);
      load();
    });
  };

  const p = d?.product;
  const margin = p && p.costCents != null ? p.priceCents - p.costCents : null;

  return (
    <main className="work">
      <WorkBar title={user.role === "admin" ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(user.role === "admin")} onLogout={onLogout} />
      <a className="back" href="/staff/productos"><ArrowLeft className="inline-icon" aria-hidden /> Productos</a>
      {error ? <p className="error">{error}</p> : null}
      {!d && !error ? <Loading /> : null}
      {d && p ? (
        <>
          <div className="page-head">
            <div>
              <p className="tag">{p.group}{!p.active ? " · oculto" : ""}</p>
              <h1>{p.name}</h1>
            </div>
            <div className="head-actions">
              <button type="button" className="secondary" onClick={() => setEdit(edit ? null : { category: p.category, name: p.name, group: p.category === "smoothie" ? "" : p.group, price: String(p.priceCents / 100), cost: p.costCents != null ? String(p.costCents / 100) : "", credits: p.package?.credits != null ? String(p.package.credits) : "", days: p.package ? String(p.package.days) : "" })}>Editar</button>
              {p.trackStock ? <button type="button" className="secondary" onClick={() => setStock({ kind: "restock", qty: "", note: "" })}>Registrar entrada</button> : null}
              {p.trackStock ? <button type="button" className="secondary" onClick={() => setStock({ kind: "adjust", qty: "", note: "" })}>Ajustar conteo</button> : null}
              <button type="button" className="link" onClick={toggle}>{p.active ? "Ocultar de ventas" : "Mostrar en ventas"}</button>
            </div>
          </div>

          {edit ? (
            <form className="panel product-form" onSubmit={save}>
              {/* No more drinks since 2026-10-29: an old smoothie or drink can only become a shop item. */}
              {p.package || p.category === "merch" ? null : d.everSold && user.role !== "admin" ? (
                <p className="muted hint">Tipo: <strong>{KIND_LABEL[p.category]}</strong>. Ya tiene ventas; si el tipo está mal, pide a administración que lo corrija.</p>
              ) : (
                <div className="seg kind" role="radiogroup" aria-label="Tipo de producto">
                  {([p.category, "merch"] as const).map((k) => (
                    <button key={k} type="button" role="radio" aria-checked={edit.category === k} className={edit.category === k ? "on" : ""} onClick={() => setEdit({ ...edit, category: k })}>{KIND_LABEL[k]}</button>
                  ))}
                </div>
              )}
              {edit.category !== p.category ? (
                <div className="warn">
                  <p>{edit.category === "merch" ? "Empezará a llevar inventario desde 0." : "Dejará de llevar inventario."}</p>
                  {d.everSold ? (
                    <p>Las ventas que ya tiene cambian a {KIND_LABEL[edit.category]} y siguen ligadas a las clientas que lo compraron.</p>
                  ) : null}
                </div>
              ) : null}
              <div className="form-row">
                <label><span className="tag">Nombre</span><input required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                {edit.category !== "smoothie" ? <label><span className="tag">Grupo</span><input value={edit.group} onChange={(e) => setEdit({ ...edit, group: e.target.value })} /></label> : null}
                <label><span className="tag">Precio de venta</span><input required inputMode="decimal" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></label>
                <label><span className="tag">Costo</span><input inputMode="decimal" placeholder="Opcional" value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value })} /></label>
                {p.package ? (
                  <>
                    <label><span className="tag">Clases <span className="muted">(vacío = ilimitado)</span></span><input inputMode="numeric" placeholder="Ilimitado" value={edit.credits ?? ""} onChange={(e) => setEdit({ ...edit, credits: e.target.value })} /></label>
                    <label><span className="tag">Vigencia en días</span><input required inputMode="numeric" value={edit.days ?? ""} onChange={(e) => setEdit({ ...edit, days: e.target.value })} /></label>
                  </>
                ) : null}
              </div>
              <p className="muted hint">Las ventas ya hechas conservan el precio{p.package ? ", las clases y la vigencia" : ""} con el que se cobraron. El cambio queda en el historial con tu nombre.</p>
              <div className="head-actions"><button type="submit" className="primary">Guardar</button><button type="button" className="link" onClick={() => setEdit(null)}>Cancelar</button></div>
            </form>
          ) : null}

          {stock ? (
            <form className="panel stock-panel" onSubmit={saveStock}>
              <h2>{stock.kind === "restock" ? "Registrar entrada" : "Ajustar conteo"}</h2>
              <p className="muted hint">{stock.kind === "restock" ? "Piezas que llegaron. Se suman a las existencias." : "Diferencia contra el conteo físico: −1 si falta una, +2 si sobran dos. El motivo queda registrado."}</p>
              <div className="search">
                <input autoFocus required inputMode="numeric" aria-label="Cantidad" placeholder={stock.kind === "restock" ? "Ej. 12" : "Ej. -1"} value={stock.qty} onChange={(e) => setStock({ ...stock, qty: e.target.value })} />
                {stock.kind === "adjust" ? <input required aria-label="Motivo" placeholder="Motivo (ej. conteo del lunes)" value={stock.note} onChange={(e) => setStock({ ...stock, note: e.target.value })} /> : null}
                <button type="submit" className="primary">Guardar</button>
                <button type="button" className="link" onClick={() => setStock(null)}>Cancelar</button>
              </div>
            </form>
          ) : null}

          {p.package && user.role === "admin" ? <SitePanel key={`${p.id}-${p.siteSection}-${p.description}-${p.buyUrl}-${p.sellOnline}`} p={p} onSaved={load} /> : null}

          <div className="kpis">
            {p.trackStock ? (
              <div className={`kpi feature${p.stockStatus === "out" || p.stockStatus === "low" ? " warn" : ""}`}>
                <span className="tag">Existencias</span>
                <strong>{p.stock}</strong>
                <span className="muted">
                  {(p.stock ?? 0) === 0 ? "Agotado" : d.stats.daysOfStock != null
                    ? `Alcanzan para ~${d.stats.daysOfStock} días al ritmo actual`
                    : "Sin ventas en 30 días"}
                </span>
              </div>
            ) : null}
            <div className="kpi"><span className="tag">Vendidos · 30 días</span><strong>{d.stats.units30}</strong><span className="muted">{d.stats.units7} en los últimos 7 días</span></div>
            <div className="kpi"><span className="tag">Ingresos · 30 días</span><strong>{mxn(d.stats.revenue30Cents)}</strong><span className="muted">{mxn(d.stats.revenueAllCents)} desde el alta</span></div>
            <div className="kpi"><span className="tag">Precio</span><strong>{mxn(p.priceCents)}</strong><span className="muted">{margin != null ? `Margen ${mxn(margin)} (${pct(margin, p.priceCents)}%)` : "Agrega el costo para ver el margen"}</span></div>
          </div>

          <section className="panel chart-panel">
            <div className="chart-head"><h2>Vendidos por día</h2><span className="muted">{d.stats.lastSaleAt ? `Última venta: ${stamp(d.stats.lastSaleAt)}` : "Todavía no se vende"}</span></div>
            <BarChart ariaLabel={`Piezas de ${p.name} vendidas por día, últimos 30 días`} data={d.byDay.map((x) => ({ label: new Date(`${x.day}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" }), values: { units: x.units } }))} series={[{ key: "units", label: "Piezas", color: "var(--cup)" }]} height={160} labelEvery={5} />
          </section>

          <section className="panel">
            <div className="seg compact" role="tablist">
              <button role="tab" aria-selected={tab === "moves"} className={tab === "moves" ? "on" : ""} onClick={() => setTab("moves")}>Inventario</button>
              <button role="tab" aria-selected={tab === "changes"} className={tab === "changes" ? "on" : ""} onClick={() => setTab("changes")}>Cambios</button>
            </div>
            {tab === "moves" ? (
              !p.trackStock ? <p className="muted">Este producto no lleva inventario.</p> : d.movements.length === 0 ? <Empty title="Sin movimientos">Registra una entrada para empezar a llevar el inventario.</Empty> : (
                <div className="table-wrap">
                  <table className="data compact">
                    <thead><tr><th>Fecha</th><th>Movimiento</th><th className="num">Cantidad</th><th className="num">Quedaron</th><th>Quién</th><th>Nota</th></tr></thead>
                    <tbody>
                      {d.movements.map((m) => (
                        <tr key={m.id} className="static">
                          <td>{stamp(m.createdAt)}</td>
                          <td><span className={`chip move-${m.kind}`}>{MOVE[m.kind]}</span></td>
                          <td className="num">{m.qty > 0 ? `+${m.qty}` : m.qty}</td>
                          <td className="num">{m.stockAfter}</td>
                          <td>{m.staffName}</td>
                          <td className="muted">{m.note ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : d.changes.length === 0 ? <p className="muted">Sin cambios registrados.</p> : (
              <div className="table-wrap">
                <table className="data compact">
                  <thead><tr><th>Fecha</th><th>Qué cambió</th><th>Antes</th><th>Después</th><th>Quién</th></tr></thead>
                  <tbody>
                    {d.changes.map((ch) => (
                      <tr key={ch.id} className="static">
                        <td>{stamp(ch.createdAt)}</td>
                        <td>{FIELD[ch.field] ?? ch.field}</td>
                        <td className="muted">{ch.field === "created" ? "" : fmtValue(ch.field, ch.oldValue)}</td>
                        <td>{ch.field === "created" ? "Producto creado" : fmtValue(ch.field, ch.newValue)}</td>
                        <td>{ch.staffName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </main>
  );
}
