import { useEffect, useState } from "react";
import { navigate } from "./nav";
import { api, errorText, mxn, pct, type Category, type User } from "./api";
import { BarChart, HBars, Legend, type Series } from "./Charts";
import { Empty, Loading, staffNav, WorkBar } from "./ui";

interface Option { id: string; name: string }
interface Report {
  days: number;
  from: string;
  to: string;
  options?: { products: (Option & { category: "shop" | "drinks" })[]; sellers: Option[] };
  kpis: { shopUnits: number; shopRevenueCents: number; drinkUnits: number; drinkRevenueCents: number; revenueCents: number; tickets: number; marginCents: number; marginCoveragePct: number };
  byDay: { day: string; shopCents: number; drinkCents: number; shopUnits: number; drinkUnits: number }[];
  byGroup: { group: string; units: number; revenueCents: number }[];
  byProduct: { id: string | null; name: string; category: Category; group: string; units: number; revenueCents: number; marginCents: number | null; rewards: number }[];
  byHour?: { hour: number; qty: number }[];
  byMethod?: { method: string; tickets: number; revenueCents: number }[];
  bySeller?: { id: string; name: string; tickets: number; revenueCents: number }[];
}

// The admin-only customer section and the low-stock alert (GET /admin/dashboard).
// Everything about sales comes from /staff/reports so the filters reach it.
interface Dash {
  kpis: { customers: number; newCustomers: number; optIn: number; salesWithCardPct: number };
  signupsByWeek: { week: string; n: number }[];
  lowStock: { name: string; stock: number }[];
}

// Smoothies left the menu on 2026-10-29: the server folds old smoothie sales
// into "Paquetes y otros" ("drinks" is the API's name for the "other" category).
const SERIES: Series[] = [
  { key: "shop", label: "Tienda", color: "var(--chart-2)" },
  { key: "drinks", label: "Paquetes y otros", color: "var(--chart-3)" },
];
const METHOD_LABEL: Record<string, string> = { cash: "Efectivo", card: "Tarjeta", stripe: "En línea", free: "Sin cobro" };
const METHOD_CLASS: Record<string, string> = { cash: "split-cash", card: "split-card", stripe: "split-online", free: "split-free" };

// Filters live in the URL (Spanish keys) so a filtered report can be shared or reloaded.
type Period = "7" | "30" | "90" | "mes" | "mes-anterior" | "rango";
interface Filters { periodo: Period; desde: string; hasta: string; categoria: string; producto: string; canal: string; pago: string; vendio: string }
const EMPTY: Filters = { periodo: "30", desde: "", hasta: "", categoria: "", producto: "", canal: "", pago: "", vendio: "" };
const PERIODS: [Period, string][] = [["7", "7 días"], ["30", "30 días"], ["90", "90 días"], ["mes", "Este mes"], ["mes-anterior", "Mes pasado"], ["rango", "Fechas…"]];
const API_VALUE: Record<string, string> = { tienda: "shop", paquetes: "drinks", recepcion: "desk", "en-linea": "online", efectivo: "cash", tarjeta: "card", stripe: "stripe", gratis: "free" };

function readFilters(): Filters {
  const q = new URLSearchParams(location.search);
  const f = { ...EMPTY };
  for (const key of Object.keys(EMPTY) as (keyof Filters)[]) { const v = q.get(key); if (v) (f as Record<string, string>)[key] = v; }
  if (!PERIODS.some(([p]) => p === f.periodo)) f.periodo = "30";
  return f;
}
function writeFilters(f: Filters) {
  const u = new URL(location.href);
  for (const key of Object.keys(EMPTY) as (keyof Filters)[]) {
    const keep = f[key] && f[key] !== EMPTY[key] && (f.periodo === "rango" || (key !== "desde" && key !== "hasta"));
    if (keep) u.searchParams.set(key, f[key]); else u.searchParams.delete(key);
  }
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}
const monthOf = (back: number) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
function query(f: Filters) {
  const q = new URLSearchParams();
  if (f.periodo === "mes") q.set("month", monthOf(0));
  else if (f.periodo === "mes-anterior") q.set("month", monthOf(1));
  else if (f.periodo === "rango" && f.desde) { q.set("from", f.desde); if (f.hasta) q.set("to", f.hasta); }
  else q.set("days", f.periodo === "rango" ? "30" : f.periodo);
  if (f.categoria) q.set("category", API_VALUE[f.categoria] ?? "");
  if (f.producto) q.set("product", f.producto);
  if (f.canal) q.set("channel", API_VALUE[f.canal] ?? "");
  if (f.pago) q.set("method", API_VALUE[f.pago] ?? "");
  if (f.vendio) q.set("seller", f.vendio);
  return q.toString();
}
const short = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

// "Ventas por periodo": one screen for every sale. What sells, how much it brings
// in and its margin for everyone; the admin also gets payment method, who sold
// and the customer section. Every filter recalculates cards, charts and tables.
export default function Reports({ user, onLogout }: { user: User; onLogout: () => void }) {
  const isAdmin = user.role === "admin";
  const [f, setF] = useState<Filters>(readFilters);
  const [unit, setUnit] = useState<"pesos" | "pzas">("pesos");
  const [r, setR] = useState<Report | null>(null);
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = query(f);

  useEffect(() => {
    writeFilters(f);
    setError(null);
    api<Report>(`/staff/reports?${q}`).then(setR).catch((e) => setError(errorText(e)));
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (isAdmin) api<Dash>("/admin/dashboard?days=30").then(setD).catch((e) => setError(errorText(e)));
  }, [isAdmin]);

  const set = (patch: Partial<Filters>) => setF((old) => ({ ...old, ...patch }));
  const filtered = f.categoria || f.producto || f.canal || f.pago || f.vendio;
  const k = r?.kpis;
  const dk = d?.kpis;
  const series = f.categoria === "tienda" ? SERIES.slice(0, 1) : f.categoria === "paquetes" ? SERIES.slice(1) : SERIES;
  const products = (r?.options?.products ?? []).filter((p) => !f.categoria || p.category === API_VALUE[f.categoria]);
  const sellers = r?.options?.sellers ?? [];
  const methods = (r?.byMethod ?? []).filter((m) => m.revenueCents > 0);
  const methodTotal = methods.reduce((n, m) => n + m.revenueCents, 0);
  const cash = methods.find((m) => m.method === "cash")?.revenueCents ?? 0;
  const days = r?.days ?? 30;
  const every = days <= 7 ? 1 : days <= 31 ? 5 : 15;
  const byPieces = unit === "pzas";
  const periodNote = r ? `${short(r.from)} – ${short(r.to)}` : "";

  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Ventas por periodo</h1>
        <div className="head-actions">
          <div className="seg compact" role="radiogroup" aria-label="Periodo">
            {PERIODS.map(([p, label]) => <button key={p} role="radio" aria-checked={f.periodo === p} className={f.periodo === p ? "on" : ""} onClick={() => set({ periodo: p, ...(p === "rango" && !f.desde && r ? { desde: r.from, hasta: r.to } : {}) })}>{label}</button>)}
          </div>
        </div>
      </div>
      <section className="panel report-filters" aria-label="Filtros">
        {f.periodo === "rango" ? (
          <>
            <label>Desde<input type="date" value={f.desde} max={f.hasta || undefined} onChange={(e) => set({ desde: e.target.value })} /></label>
            <label>Hasta<input type="date" value={f.hasta} min={f.desde || undefined} onChange={(e) => set({ hasta: e.target.value })} /></label>
          </>
        ) : null}
        <label>Categoría
          <select value={f.categoria} onChange={(e) => set({ categoria: e.target.value, producto: "" })}>
            <option value="">Todas</option><option value="tienda">Tienda</option><option value="paquetes">Paquetes y otros</option>
          </select>
        </label>
        <label>Producto o paquete
          <select value={f.producto} onChange={(e) => set({ producto: e.target.value })}>
            <option value="">Todos</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {f.producto && !products.some((p) => p.id === f.producto) ? <option value={f.producto}>Sin ventas en el periodo</option> : null}
          </select>
        </label>
        <label>Canal
          <select value={f.canal} onChange={(e) => set({ canal: e.target.value, ...(e.target.value === "en-linea" ? { vendio: "" } : {}) })}>
            <option value="">Todos</option><option value="recepcion">Recepción</option><option value="en-linea">En línea</option>
          </select>
        </label>
        {isAdmin ? (
          <>
            <label>Forma de pago
              <select value={f.pago} onChange={(e) => set({ pago: e.target.value })}>
                <option value="">Todas</option><option value="efectivo">Efectivo</option><option value="tarjeta">Tarjeta</option><option value="stripe">En línea</option><option value="gratis">Sin cobro</option>
              </select>
            </label>
            <label>Vendió
              <select value={f.vendio} disabled={f.canal === "en-linea"} onChange={(e) => set({ vendio: e.target.value })}>
                <option value="">Todo el equipo</option>
                {sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </>
        ) : null}
        {filtered ? <button className="link" onClick={() => set({ categoria: "", producto: "", canal: "", pago: "", vendio: "" })}>Quitar filtros</button> : null}
      </section>
      {error ? <p className="error">{error}</p> : null}
      {!r && !error ? <Loading /> : null}
      {d?.lowStock.length ? (
        <p className="alert">Poco inventario: {d.lowStock.map((p) => `${p.name} (${p.stock})`).join(", ")}. <a href="/staff/inventario">Ver inventario</a></p>
      ) : null}
      {r && k ? (
        <>
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Ingresos</span><strong>{mxn(k.revenueCents)}</strong><span className="muted">{k.tickets} tickets · {periodNote}{methodTotal && !f.pago ? ` · ${pct(cash, methodTotal)}% en efectivo` : ""}</span></div>
            {f.categoria !== "paquetes" ? <div className="kpi"><span className="tag">Tienda</span><strong>{k.shopUnits} pzas</strong><span className="muted">{mxn(k.shopRevenueCents)} · {pct(k.shopRevenueCents, k.revenueCents)}% de los ingresos</span></div> : null}
            {f.categoria !== "tienda" ? <div className="kpi"><span className="tag">Paquetes y otros</span><strong>{k.drinkUnits}</strong><span className="muted">{mxn(k.drinkRevenueCents)} · {pct(k.drinkRevenueCents, k.revenueCents)}% de los ingresos</span></div> : null}
            <div className="kpi"><span className="tag">Margen</span><strong>{mxn(k.marginCents)}</strong><span className="muted">{k.marginCoveragePct < 100 ? `Calculado sobre el ${k.marginCoveragePct}% de las ventas: falta el costo de algunos productos` : "Con el costo de todos los productos"}</span></div>
          </div>

          {k.revenueCents === 0 && k.tickets === 0 ? <Empty title={filtered ? "Sin ventas con estos filtros" : "Sin ventas en este periodo"}>{filtered ? "Prueba con otro periodo o quita algún filtro." : "Las gráficas se llenan en cuanto el Front Desk registre ventas en Nueva venta."}</Empty> : (
            <>
              <section className="panel chart-panel">
                <div className="chart-head">
                  <h2>{byPieces ? "Piezas por día" : "Ingresos por día"}</h2>
                  <Legend series={series} />
                  <div className="seg compact" role="radiogroup" aria-label="Medir en">
                    {([["pesos", "Pesos"], ["pzas", "Piezas"]] as const).map(([u, label]) => <button key={u} role="radio" aria-checked={unit === u} className={unit === u ? "on" : ""} onClick={() => setUnit(u)}>{label}</button>)}
                  </div>
                </div>
                <BarChart
                  ariaLabel={byPieces ? "Piezas vendidas por día" : "Ingresos por día en pesos"}
                  data={r.byDay.map((x) => ({ label: short(x.day), values: byPieces ? { drinks: x.drinkUnits, shop: x.shopUnits } : { drinks: Math.round(x.drinkCents / 100), shop: Math.round(x.shopCents / 100) } }))}
                  series={series}
                  labelEvery={every}
                />
              </section>
              <div className="chart-grid">
                <section className="panel chart-panel">
                  <h2>Por grupo</h2>
                  <HBars rows={r.byGroup.map((g) => ({ label: g.group, value: g.revenueCents, note: `${g.units} pzas` }))} valueLabel={mxn} />
                </section>
                <section className="panel chart-panel">
                  <h2>Más vendidos (piezas)</h2>
                  <HBars rows={[...r.byProduct].sort((a, b) => b.units - a.units).slice(0, 8).map((p) => ({ label: p.name, value: p.units, note: p.rewards ? `${p.rewards} gratis` : undefined }))} valueLabel={(v) => `${v}`} />
                </section>
                {r.byHour?.some((h) => h.qty) ? (
                  <section className="panel chart-panel">
                    <h2>Horas pico (tickets)</h2>
                    <BarChart ariaLabel="Tickets por hora del día" data={r.byHour.map((h) => ({ label: `${h.hour}h`, values: { qty: h.qty } }))} series={[{ key: "qty", label: "Tickets", color: "var(--chart-2)" }]} height={160} labelEvery={2} />
                  </section>
                ) : null}
                {isAdmin ? (
                  <section className="panel chart-panel">
                    <h2>Forma de pago</h2>
                    {methodTotal ? (
                      <>
                        <div className="split" role="img" aria-label={methods.map((m) => `${METHOD_LABEL[m.method] ?? m.method} ${pct(m.revenueCents, methodTotal)}%`).join(", ")}>
                          {methods.map((m) => <span key={m.method} style={{ width: `${pct(m.revenueCents, methodTotal)}%` }} className={METHOD_CLASS[m.method] ?? "split-card"} />)}
                        </div>
                        <div className="split-legend">
                          {methods.map((m) => <span key={m.method}><i className={METHOD_CLASS[m.method] ?? "split-card"} />{METHOD_LABEL[m.method] ?? m.method} {mxn(m.revenueCents)}</span>)}
                        </div>
                      </>
                    ) : <p className="muted">Sin cobros en el periodo.</p>}
                  </section>
                ) : null}
                {isAdmin && r.bySeller?.length ? (
                  <section className="panel chart-panel">
                    <h2>Quién vendió (recepción)</h2>
                    <HBars rows={r.bySeller.map((s) => ({ label: s.name, value: s.revenueCents, note: `${s.tickets} tickets` }))} valueLabel={mxn} />
                  </section>
                ) : null}
              </div>
              <section className="panel">
                <h2>Detalle por producto</h2>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Producto</th><th>Grupo</th><th className="num">Piezas</th><th className="num">Ingresos</th><th className="num">Margen</th></tr></thead>
                    <tbody>
                      {r.byProduct.map((p) => (
                        <tr key={p.id ?? "otros"} onClick={p.id ? () => navigate(`/staff/productos/${p.id}`) : undefined}>
                          <td><strong>{p.name}</strong>{p.id ? null : <span className="muted block small">Productos que ya no se venden</span>}{p.rewards ? <span className="muted block small">{p.rewards} gratis por premio</span> : null}</td>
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

          {d && dk ? (
            <>
              <h2 className="tag section-title">Clientas · últimos 30 días</h2>
              <div className="kpis">
                <div className="kpi"><span className="tag">Clientas</span><strong>{dk.customers}</strong><span className="muted">+{dk.newCustomers} nuevas · {dk.optIn} aceptan promos</span></div>
                <div className="kpi"><span className="tag">Ventas a nombre de una clienta</span><strong>{dk.salesWithCardPct}%</strong><span className="muted">Del total de tickets</span></div>
              </div>
              <section className="panel chart-panel">
                <h2>Registros por semana</h2>
                <BarChart ariaLabel="Clientas nuevas por semana, últimas 12 semanas" data={d.signupsByWeek.map((w) => ({ label: short(w.week), values: { n: w.n } }))} series={[{ key: "n", label: "Registros", color: "var(--ink-soft)" }]} height={160} labelEvery={3} />
              </section>
            </>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
