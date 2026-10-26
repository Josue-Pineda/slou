import { useEffect, useState } from "react";
import { api, errorText, mxn, type User } from "./api";
import { BarChart, HBars, Legend, type Series } from "./Charts";
import ClassStats from "./ClassStats";
import Retention from "./Retention";
import { Empty, Loading, staffNav, WorkBar } from "./ui";

interface Dash {
  days: number;
  from: string;
  to: string;
  kpis: {
    customers: number; newCustomers: number; optIn: number; sales: number; revenueCents: number; cashCents: number; cardCents: number;
    salesWithCardPct: number; smoothies: number; rewardsRedeemed: number; merch: number; drinks: number; rewardsPending: number;
  };
  byDay: { day: string; smoothies: number; merch: number; drinks: number }[];
  byProduct: { name: string; category: string; qty: number; revenue: number; rewards: number }[];
  byHour: { hour: number; qty: number }[];
  signupsByWeek: { week: string; n: number }[];
  lowStock: { name: string; stock: number }[];
}

const SALES_SERIES: Series[] = [
  { key: "smoothies", label: "Smoothies", color: "var(--cup)" },
  { key: "drinks", label: "Bebidas", color: "var(--chart-3)" },
  { key: "merch", label: "Artículos", color: "var(--chart-2)" },
];
const short = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

export default function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [days, setDays] = useState(30);
  const [view, setView] = useState<"sales" | "classes" | "retention">(() => ({ clases: "classes", retencion: "retention" } as const)[new URLSearchParams(location.search).get("ver") ?? ""] ?? "sales");
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api<Dash>(`/admin/dashboard?days=${days}`).then(setD).catch((e) => setError(errorText(e)));
  }, [days]);

  const k = d?.kpis;
  const noSales = k && k.sales === 0;
  const cashPct = k && k.revenueCents ? Math.round((k.cashCents / k.revenueCents) * 100) : 0;

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Estadísticas</h1>
        <div className="seg compact" role="radiogroup" aria-label="Qué ver">
          {([["sales", "Ventas"], ["classes", "Clases"], ["retention", "Retención"]] as const).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={view === v} className={view === v ? "on" : ""} onClick={() => { setView(v); history.replaceState(null, "", v === "classes" ? "?ver=clases" : v === "retention" ? "?ver=retencion" : location.pathname); }}>{label}</button>
          ))}
        </div>
        {view !== "retention" ? <div className="seg compact" role="radiogroup" aria-label="Periodo">
          {[7, 30, 90].map((n) => (
            <button key={n} role="radio" aria-checked={days === n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{n} días</button>
          ))}
        </div> : null}
      </div>
      {view === "classes" ? <ClassStats days={days} /> : null}
      {view === "retention" ? <Retention /> : null}
      {view === "sales" && error ? <p className="error">{error}</p> : null}
      {view === "sales" && !d && !error ? <Loading /> : null}
      {view === "sales" && d && k ? (
        <>
          {d.lowStock.length ? (
            <p className="alert">Poco inventario: {d.lowStock.map((p) => `${p.name} (${p.stock})`).join(", ")}. <a href="/staff/inventario">Ver inventario</a></p>
          ) : null}
          <div className="kpis">
            <div className="kpi feature"><span className="tag">Smoothies vendidos</span><strong>{k.smoothies}</strong><span className="muted">{k.rewardsRedeemed} gratis entregados</span></div>
            <div className="kpi"><span className="tag">Ventas</span><strong>{mxn(k.revenueCents)}</strong><span className="muted">{k.sales} tickets · {cashPct}% en efectivo</span></div>
            <div className="kpi"><span className="tag">Clientas</span><strong>{k.customers}</strong><span className="muted">+{k.newCustomers} en el periodo · {k.optIn} aceptan promos</span></div>
            <div className="kpi"><span className="tag">Ventas con tarjeta Slou</span><strong>{k.salesWithCardPct}%</strong><span className="muted">{k.rewardsPending} premios por canjear</span></div>
          </div>

          {noSales ? <Empty title="Aún no hay ventas en este periodo">Las gráficas se llenan en cuanto recepción registre ventas en Nueva venta.</Empty> : null}

          <section className="panel chart-panel">
            <div className="chart-head"><h2>Ventas por día</h2><Legend series={SALES_SERIES} /></div>
            <BarChart
              ariaLabel="Smoothies, bebidas y artículos vendidos por día"
              data={d.byDay.map((x) => ({ label: short(x.day), values: { smoothies: x.smoothies, drinks: x.drinks, merch: x.merch } }))}
              series={SALES_SERIES}
              labelEvery={days <= 7 ? 1 : days <= 30 ? 5 : 15}
            />
          </section>

          <div className="chart-grid">
            <section className="panel chart-panel">
              <h2>Lo más vendido</h2>
              {d.byProduct.length ? (
                <HBars rows={d.byProduct.map((p) => ({ label: p.name, value: p.qty, note: p.rewards ? `${p.rewards} gratis` : undefined }))} valueLabel={(v) => `${v}`} />
              ) : <p className="muted">Sin ventas todavía.</p>}
            </section>
            <section className="panel chart-panel">
              <h2>Horas pico (smoothies)</h2>
              <BarChart ariaLabel="Smoothies por hora del día" data={d.byHour.map((h) => ({ label: `${h.hour}h`, values: { qty: h.qty } }))} series={[{ key: "qty", label: "Smoothies", color: "var(--cup)" }]} height={160} labelEvery={2} />
            </section>
            <section className="panel chart-panel">
              <h2>Registros por semana</h2>
              <BarChart ariaLabel="Clientas nuevas por semana, últimas 12 semanas" data={d.signupsByWeek.map((w) => ({ label: short(w.week), values: { n: w.n } }))} series={[{ key: "n", label: "Registros", color: "var(--ink-soft)" }]} height={160} labelEvery={3} />
            </section>
            <section className="panel chart-panel">
              <h2>Forma de pago</h2>
              {k.revenueCents ? (
                <>
                  <div className="split" role="img" aria-label={`Efectivo ${cashPct}%, tarjeta ${100 - cashPct}%`}>
                    <span style={{ width: `${cashPct}%` }} className="split-cash" />
                    <span style={{ width: `${100 - cashPct}%` }} className="split-card" />
                  </div>
                  <div className="split-legend">
                    <span><i className="split-cash" />Efectivo {mxn(k.cashCents)}</span>
                    <span><i className="split-card" />Tarjeta {mxn(k.cardCents)}</span>
                  </div>
                </>
              ) : <p className="muted">Sin ventas todavía.</p>}
            </section>
          </div>
        </>
      ) : null}
    </main>
  );
}
