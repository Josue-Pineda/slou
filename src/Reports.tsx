import { useEffect, useState } from "react";
import { api, errorText, mxn, pct, type Category, type User } from "./api";
import { BarChart, HBars, Legend, type Series } from "./Charts";
import { Empty, Loading, staffNav, WorkBar } from "./ui";

interface Report {
  days: number;
  kpis: { smoothieUnits: number; smoothieRevenueCents: number; shopUnits: number; shopRevenueCents: number; drinkUnits: number; drinkRevenueCents: number; revenueCents: number; tickets: number; marginCents: number; marginCoveragePct: number };
  byDay: { day: string; smoothieCents: number; shopCents: number; drinkCents: number }[];
  byGroup: { group: string; units: number; revenueCents: number }[];
  byProduct: { id: string; name: string; category: Category; group: string; units: number; revenueCents: number; marginCents: number | null; rewards: number }[];
}

const SCOPES = [
  { key: "all", label: "Todo" },
  { key: "smoothie", label: "Smoothies" },
  { key: "drinks", label: "Bebidas" },
  { key: "shop", label: "Tienda" },
];
const SERIES: Series[] = [
  { key: "smoothie", label: "Smoothies", color: "var(--cup)" },
  { key: "drinks", label: "Bebidas", color: "var(--chart-3)" },
  { key: "shop", label: "Tienda", color: "var(--chart-2)" },
];
const short = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

// Sales by product for reception: what sells, how much it brings in, and its margin.
export default function Reports({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [days, setDays] = useState(30);
  const [scope, setScope] = useState("all");
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api<Report>(`/staff/reports?days=${days}&scope=${scope}`).then(setR).catch((e) => setError(errorText(e)));
  }, [days, scope]);

  const k = r?.kpis;
  const series = scope === "all" ? SERIES : SERIES.filter((s) => s.key === scope);

  return (
    <main className="work">
      <WorkBar title={user.role === "admin" ? "Administración" : "Recepción"} user={user.name ?? user.email} nav={staffNav(user.role === "admin")} onLogout={onLogout} />
      <div className="page-head">
        <h1>Reportes de ventas</h1>
        <div className="head-actions">
          <div className="seg compact" role="radiogroup" aria-label="Qué ventas">
            {SCOPES.map((s) => <button key={s.key} role="radio" aria-checked={scope === s.key} className={scope === s.key ? "on" : ""} onClick={() => setScope(s.key)}>{s.label}</button>)}
          </div>
          <div className="seg compact" role="radiogroup" aria-label="Periodo">
            {[7, 30, 90].map((n) => <button key={n} role="radio" aria-checked={days === n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{n} días</button>)}
          </div>
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!r && !error ? <Loading /> : null}
      {r && k ? (
        <>
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Ingresos</span><strong>{mxn(k.revenueCents)}</strong><span className="muted">{k.tickets} tickets</span></div>
            {scope === "all" || scope === "smoothie" ? <div className="kpi"><span className="tag">Smoothies</span><strong>{k.smoothieUnits}</strong><span className="muted">{mxn(k.smoothieRevenueCents)}</span></div> : null}
            {scope === "all" || scope === "drinks" ? <div className="kpi"><span className="tag">Bebidas</span><strong>{k.drinkUnits}</strong><span className="muted">{mxn(k.drinkRevenueCents)} · café, matcha…</span></div> : null}
            {scope === "all" || scope === "shop" ? <div className="kpi"><span className="tag">Tienda</span><strong>{k.shopUnits} pzas</strong><span className="muted">{mxn(k.shopRevenueCents)} · {pct(k.shopRevenueCents, k.revenueCents)}% de los ingresos</span></div> : null}
            <div className="kpi"><span className="tag">Margen</span><strong>{mxn(k.marginCents)}</strong><span className="muted">{k.marginCoveragePct < 100 ? `Calculado sobre el ${k.marginCoveragePct}% de las ventas: falta el costo de algunos productos` : "Con el costo de todos los productos"}</span></div>
          </div>

          {k.revenueCents === 0 ? <Empty title="Sin ventas en este periodo">Las gráficas se llenan en cuanto se registren ventas.</Empty> : (
            <>
              <section className="panel chart-panel">
                <div className="chart-head"><h2>Ingresos por día</h2><Legend series={series} /></div>
                <BarChart
                  ariaLabel="Ingresos por día en pesos"
                  data={r.byDay.map((x) => ({ label: short(x.day), values: { smoothie: Math.round(x.smoothieCents / 100), drinks: Math.round(x.drinkCents / 100), shop: Math.round(x.shopCents / 100) } }))}
                  series={series}
                  labelEvery={days <= 7 ? 1 : days <= 30 ? 5 : 15}
                />
              </section>
              <div className="chart-grid">
                <section className="panel chart-panel">
                  <h2>Por grupo</h2>
                  <HBars rows={r.byGroup.map((g) => ({ label: g.group, value: g.revenueCents, note: `${g.units} pzas` }))} valueLabel={mxn} />
                </section>
                <section className="panel chart-panel">
                  <h2>Más vendidos (piezas)</h2>
                  <HBars rows={[...r.byProduct].sort((a, b) => b.units - a.units).slice(0, 8).map((p) => ({ label: p.name, value: p.units }))} valueLabel={(v) => `${v}`} />
                </section>
              </div>
              <section className="panel">
                <h2>Detalle por producto</h2>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Producto</th><th>Grupo</th><th className="num">Piezas</th><th className="num">Ingresos</th><th className="num">Margen</th></tr></thead>
                    <tbody>
                      {r.byProduct.map((p) => (
                        <tr key={p.id} onClick={() => (location.href = `/staff/productos/${p.id}`)}>
                          <td><strong>{p.name}</strong>{p.rewards ? <span className="muted block small">{p.rewards} gratis por premio</span> : null}</td>
                          <td>{p.group}</td>
                          <td className="num">{p.units}</td>
                          <td className="num">{mxn(p.revenueCents)}</td>
                          <td className="num">{p.marginCents != null ? `${mxn(p.marginCents)} · ${pct(p.marginCents, p.revenueCents)}%` : <span className="muted">Sin costo</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      ) : null}
    </main>
  );
}
