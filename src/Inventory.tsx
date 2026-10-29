import { useEffect, useMemo, useState } from "react";
import { navigate } from "./nav";
import { api, dateOf, errorText, mxn, type Product, type User } from "./api";
import { Empty, Loading, staffNav, WorkBar } from "./ui";

interface Item extends Product { sold30: number; lastRestockAt: string | null; daysOfStock: number | null; status: "ok" | "low" | "out" }
interface Inv { items: Item[]; totals: { units: number; valueAtPriceCents: number; valueAtCostCents: number; withoutCost: number; low: number; out: number } }

const FILTERS = [
  { key: "all", label: "Todo" },
  { key: "low", label: "Poco inventario" },
  { key: "out", label: "Agotados" },
] as const;
const STATUS = { ok: "", low: "Poco", out: "Agotado" };
// Below zero means more was sold than was ever entered: a missing restock or a miscount, not an empty shelf.
const statusLabel = (i: Item) => ((i.stock ?? 0) < 0 ? "Revisar conteo" : STATUS[i.status]);

export default function Inventory({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [inv, setInv] = useState<Inv | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "low" | "out">("all");
  const [group, setGroup] = useState("all");

  useEffect(() => {
    api<Inv>("/staff/inventory").then(setInv).catch((e) => setError(errorText(e)));
  }, []);

  const groups = useMemo(() => [...new Set((inv?.items ?? []).map((i) => i.group))].sort((a, b) => a.localeCompare(b, "es")), [inv]);
  const rows = (inv?.items ?? []).filter((i) => (filter === "all" || i.status === filter) && (group === "all" || i.group === group));
  const t = inv?.totals;

  return (
    <main className="work">
      <WorkBar title={user.role === "admin" ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(user.role === "admin")} onLogout={onLogout} />
      <div className="page-head"><h1>Inventario</h1><a className="button small" href="/staff/productos">Registrar entrada</a></div>
      {error ? <p className="error">{error}</p> : null}
      {!inv && !error ? <Loading /> : null}
      {t ? (
        <div className="kpis">
          <div className="kpi feature"><span className="tag">Piezas en tienda</span><strong>{t.units}</strong><span className="muted">{inv!.items.length} productos</span></div>
          <div className="kpi"><span className="tag">Valor a precio de venta</span><strong>{mxn(t.valueAtPriceCents)}</strong><span className="muted">Lo que entraría si se vende todo</span></div>
          <div className="kpi"><span className="tag">Valor a costo</span><strong>{mxn(t.valueAtCostCents)}</strong><span className="muted">{t.withoutCost ? `${t.withoutCost} productos sin costo capturado` : "Dinero invertido en mercancía"}</span></div>
          <div className={`kpi${t.out + t.low ? " warn" : ""}`}><span className="tag">Por surtir</span><strong>{t.out + t.low}</strong><span className="muted">{t.out} agotados · {t.low} con 3 o menos</span></div>
        </div>
      ) : null}
      {inv && inv.items.length === 0 ? <Empty title="Todavía no hay productos de tienda">Agrega pinzas, calcetas o ropa en <a href="/staff/productos">Productos</a> y aquí verás sus existencias.</Empty> : null}
      {inv && inv.items.length > 0 ? (
        <>
          <div className="filters row">
            <div className="chips" role="radiogroup" aria-label="Estado">
              {FILTERS.map((f) => (
                <button key={f.key} role="radio" aria-checked={filter === f.key} className={filter === f.key ? "chip on" : "chip"} onClick={() => setFilter(f.key)}>{f.label}</button>
              ))}
            </div>
            {groups.length > 1 ? (
              <select aria-label="Grupo" value={group} onChange={(e) => setGroup(e.target.value)} className="narrow">
                <option value="all">Todos los grupos</option>
                {groups.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            ) : null}
          </div>
          {rows.length === 0 ? <Empty title="Nada en este filtro">Todo está surtido.</Empty> : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr><th>Producto</th><th>Grupo</th><th className="num">Existencias</th><th className="num">Vendidos 30 días</th><th className="num">Alcanza para</th><th className="num">Valor</th><th>Última entrada</th></tr>
                </thead>
                <tbody>
                  {rows.map((i) => (
                    <tr key={i.id} onClick={() => navigate(`/staff/productos/${i.id}`)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && navigate(`/staff/productos/${i.id}`)}>
                      <td><strong>{i.name}</strong>{!i.active ? <span className="chip">Oculto</span> : null}</td>
                      <td>{i.group}</td>
                      <td className="num"><span className={`stock ${i.status}`}>{i.stock}</span>{statusLabel(i) ? <span className={`chip st-${i.status}`}>{statusLabel(i)}</span> : null}</td>
                      <td className="num">{i.sold30}</td>
                      <td className="num">{i.daysOfStock != null ? `${i.daysOfStock} días` : <span className="muted">—</span>}</td>
                      <td className="num">{mxn(Math.max(0, i.stock ?? 0) * i.priceCents)}</td>
                      <td>{i.lastRestockAt ? dateOf(i.lastRestockAt) : <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted hint">“Alcanza para” usa el ritmo de venta de los últimos 30 días. “Revisar conteo” significa que se vendieron más piezas de las registradas: falta capturar una entrada o ajustar el conteo. Toca un producto para ver cada entrada, venta y ajuste.</p>
        </>
      ) : null}
    </main>
  );
}
