import { useEffect, useState } from "react";
import { navigate } from "./nav";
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

// The admin-only half of the screen: the loyalty card, payment method, hours and
// sign-ups (GET /admin/dashboard). Reception sees the sales report alone.
interface Dash {
  kpis: { customers: number; newCustomers: number; optIn: number; sales: number; revenueCents: number; cashCents: number; cardCents: number; onlineCents?: number; salesWithCardPct: number; smoothies: number; rewardsRedeemed: number; rewardsPending: number };
  byDay: { day: string; smoothies: number; merch: number; drinks: number }[];
  byHour: { hour: number; qty: number }[];
  signupsByWeek: { week: string; n: number }[];
  lowStock: { name: string; stock: number }[];
}

// Smoothies left the menu on 2026-10-29 (the new place has no kitchen): they
// show up only for periods that had them. "drinks" is the API's name for the
// "other" category, which is now mostly class packages.
const SCOPES = [
  { key: "all", label: "Todo" },
  { key: "shop", label: "Tienda" },
  { key: "drinks", label: "Paquetes" },
  { key: "smoothie", label: "Smoothies" },
];
const SERIES: Series[] = [
  { key: "shop", label: "Tienda", color: "var(--chart-2)" },
  { key: "drinks", label: "Paquetes", color: "var(--chart-3)" },
  { key: "smoothie", label: "Smoothies", color: "var(--cup)" },
];
const short = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

// "Reporte de ventas": one screen for every counter sale. What sells, how much
// it brings in and its margin for everyone; the admin also gets payment method,
// peak hours and sign-ups (what used to be Estadísticas → Ventas).
export default function Reports({ user, onLogout }: { user: User; onLogout: () => void }) {
  const isAdmin = user.role === "admin";
  const [days, setDays] = useState(30);
  const [scope, setScope] = useState("all");
  const [unit, setUnit] = useState<"pesos" | "pzas">("pesos");
  const [r, setR] = useState<Report | null>(null);
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api<Report>(`/staff/reports?days=${days}&scope=${scope}`).then(setR).catch((e) => setError(errorText(e)));
  }, [days, scope]);
  useEffect(() => {
    if (isAdmin) api<Dash>(`/admin/dashboard?days=${days}`).then(setD).catch((e) => setError(errorText(e)));
  }, [days, isAdmin]);

  const k = r?.kpis;
  const hadSmoothies = scope === "smoothie" || (k?.smoothieUnits ?? 0) > 0;
  const scopes = SCOPES.filter((s) => s.key !== "smoothie" || hadSmoothies);
  const series = scope === "all" ? SERIES.filter((s) => s.key !== "smoothie" || hadSmoothies) : SERIES.filter((s) => s.key === scope);
  const dk = d?.kpis;
  const cashPct = dk && dk.revenueCents ? Math.round((dk.cashCents / dk.revenueCents) * 100) : 0;
  // Paid online with Stripe (packages bought in the app or the website).
  const onlinePct = dk && dk.revenueCents ? Math.round(((dk.onlineCents ?? 0) / dk.revenueCents) * 100) : 0;
  const cardPct = Math.max(0, 100 - cashPct - onlinePct);
  const every = days <= 7 ? 1 : days <= 30 ? 5 : 15;
  // Pieces per day come from the dashboard (admin); reception sees pesos only.
  const byPieces = unit === "pzas" && d;

  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Reporte de ventas</h1>
        <div className="head-actions">
          <div className="seg compact" role="radiogroup" aria-label="Qué ventas">
            {scopes.map((s) => <button key={s.key} role="radio" aria-checked={scope === s.key} className={scope === s.key ? "on" : ""} onClick={() => setScope(s.key)}>{s.label}</button>)}
          </div>
          <div className="seg compact" role="radiogroup" aria-label="Periodo">
            {[7, 30, 90].map((n) => <button key={n} role="radio" aria-checked={days === n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{n} días</button>)}
          </div>
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!r && !error ? <Loading /> : null}
      {d?.lowStock.length ? (
        <p className="alert">Poco inventario: {d.lowStock.map((p) => `${p.name} (${p.stock})`).join(", ")}. <a href="/staff/inventario">Ver inventario</a></p>
      ) : null}
      {r && k ? (
        <>
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Ingresos</span><strong>{mxn(k.revenueCents)}</strong><span className="muted">{k.tickets} tickets{dk && scope === "all" ? ` · ${cashPct}% en efectivo` : ""}</span></div>
            {scope === "all" || scope === "shop" ? <div className="kpi"><span className="tag">Tienda</span><strong>{k.shopUnits} pzas</strong><span className="muted">{mxn(k.shopRevenueCents)} · {pct(k.shopRevenueCents, k.revenueCents)}% de los ingresos</span></div> : null}
            {scope === "drinks" || (scope === "all" && k.drinkUnits > 0) ? <div className="kpi"><span className="tag">Paquetes y otros</span><strong>{k.drinkUnits}</strong><span className="muted">{mxn(k.drinkRevenueCents)}</span></div> : null}
            {(scope === "all" || scope === "smoothie") && hadSmoothies ? <div className="kpi"><span className="tag">Smoothies</span><strong>{k.smoothieUnits}</strong><span className="muted">{mxn(k.smoothieRevenueCents)} · ya no se venden</span></div> : null}
            <div className="kpi"><span className="tag">Margen</span><strong>{mxn(k.marginCents)}</strong><span className="muted">{k.marginCoveragePct < 100 ? `Calculado sobre el ${k.marginCoveragePct}% de las ventas: falta el costo de algunos productos` : "Con el costo de todos los productos"}</span></div>
          </div>

          {k.revenueCents === 0 ? <Empty title="Sin ventas en este periodo">Las gráficas se llenan en cuanto el Front Desk registre ventas en Nueva venta.</Empty> : (
            <>
              <section className="panel chart-panel">
                <div className="chart-head">
                  <h2>{byPieces ? "Piezas por día" : "Ingresos por día"}</h2>
                  <Legend series={series} />
                  {isAdmin ? (
                    <div className="seg compact" role="radiogroup" aria-label="Medir en">
                      {([["pesos", "Pesos"], ["pzas", "Piezas"]] as const).map(([u, label]) => <button key={u} role="radio" aria-checked={unit === u} className={unit === u ? "on" : ""} onClick={() => setUnit(u)}>{label}</button>)}
                    </div>
                  ) : null}
                </div>
                {byPieces ? (
                  <BarChart
                    ariaLabel="Piezas vendidas por día"
                    data={d.byDay.map((x) => ({ label: short(x.day), values: { smoothie: x.smoothies, drinks: x.drinks, shop: x.merch } }))}
                    series={series}
                    labelEvery={every}
                  />
                ) : (
                  <BarChart
                    ariaLabel="Ingresos por día en pesos"
                    data={r.byDay.map((x) => ({ label: short(x.day), values: { smoothie: Math.round(x.smoothieCents / 100), drinks: Math.round(x.drinkCents / 100), shop: Math.round(x.shopCents / 100) } }))}
                    series={series}
                    labelEvery={every}
                  />
                )}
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
                {d && dk ? (
                  <>
                    <section className="panel chart-panel">
                      <h2>Horas pico (tickets)</h2>
                      <BarChart ariaLabel="Tickets por hora del día" data={d.byHour.map((h) => ({ label: `${h.hour}h`, values: { qty: h.qty } }))} series={[{ key: "qty", label: "Tickets", color: "var(--chart-2)" }]} height={160} labelEvery={2} />
                    </section>
                    <section className="panel chart-panel">
                      <h2>Forma de pago</h2>
                      {dk.revenueCents ? (
                        <>
                          <div className="split" role="img" aria-label={`Efectivo ${cashPct}%, tarjeta ${cardPct}%${onlinePct ? `, en línea ${onlinePct}%` : ""}`}>
                            <span style={{ width: `${cashPct}%` }} className="split-cash" />
                            <span style={{ width: `${cardPct}%` }} className="split-card" />
                            {onlinePct ? <span style={{ width: `${onlinePct}%` }} className="split-online" /> : null}
                          </div>
                          <div className="split-legend">
                            <span><i className="split-cash" />Efectivo {mxn(dk.cashCents)}</span>
                            <span><i className="split-card" />Tarjeta {mxn(dk.cardCents)}</span>
                            {dk.onlineCents ? <span><i className="split-online" />En línea {mxn(dk.onlineCents)}</span> : null}
                          </div>
                        </>
                      ) : <p className="muted">Sin ventas todavía.</p>}
                    </section>
                  </>
                ) : null}
              </div>
              <section className="panel">
                <h2>Detalle por producto</h2>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Producto</th><th>Grupo</th><th className="num">Piezas</th><th className="num">Ingresos</th><th className="num">Margen</th></tr></thead>
                    <tbody>
                      {r.byProduct.map((p) => (
                        <tr key={p.id} onClick={() => navigate(`/staff/productos/${p.id}`)}>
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

          {d && dk ? (
            <>
              <h2 className="tag section-title">Clientas</h2>
              <div className="kpis">
                <div className="kpi"><span className="tag">Clientas</span><strong>{dk.customers}</strong><span className="muted">+{dk.newCustomers} en el periodo · {dk.optIn} aceptan promos</span></div>
                <div className="kpi"><span className="tag">Ventas a nombre de una clienta</span><strong>{dk.salesWithCardPct}%</strong><span className="muted">Del total de tickets del periodo</span></div>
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
