import { useCallback, useEffect, useState } from "react";
import { CircleCheck, Lightbulb } from "lucide-react";
import { api, errorText, mxn, type User } from "./api";
import { BarChart, Donut, HBars, Legend } from "./Charts";
import ClientInsights from "./ClientInsights";
import { Loading, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";

// Admin home: what matters today and this month on one screen, with the
// alerts that used to wait until someone went looking. Details are one tap away.

// `post`: the alert's action can be done right here (e.g. confirm a payment); otherwise it links to `href`.
export interface HomeAlert { tone: "warn" | "info"; text: string; href: string; action: string; post?: string }
export interface HomeData {
  today: string;
  sales: { sales: number; cents: number };
  classes: { scheduled: number; recorded: number; overdue: number };
  alerts: HomeAlert[];
  finance: null | { month: string; income: number; expenses: number; result: number; owed: number; fixedPending: { name: string; lastCents: number | null }[] };
  insights?: HomeInsights | null;
}
// Admins only: what the charts on the home screen draw, and the sentences that read them.
export interface HomeInsights {
  incomeMix: { label: string; cents: number }[];
  expenseMix: { label: string; cents: number }[];
  week: { date: string; visits: number }[];
  thisWeek: number;
  lastWeek: number;
  visitsMix: { label: string; visits: number }[];
  occupancy: { label: string; classes: number; avg: number }[];
  beds: number;
  winBack: { count: number; names: string[] };
  highlights: string[];
}

// "$45.2k": fits inside a ring.
const compact = (cents: number) => {
  const p = cents / 100;
  if (Math.abs(p) >= 1_000_000) return `$${(p / 1_000_000).toFixed(1)}M`;
  return Math.abs(p) >= 1000 ? `$${(p / 1000).toFixed(Math.abs(p) >= 100_000 ? 0 : 1)}k` : `$${Math.round(p)}`;
};
const WEEK_SERIES = [
  { key: "before", label: "Semana anterior", color: "var(--chart-2)" },
  { key: "now", label: "Últimos 7 días", color: "var(--ink)" },
];
// Day of the month: unique across the two weeks (bars are keyed by label).
const dayLabel = (date: string) => String(Number(date.slice(8)));

function HomeCharts({ i }: { i: HomeInsights }) {
  const income = i.incomeMix.reduce((n, r) => n + r.cents, 0);
  const spent = i.expenseMix.reduce((n, r) => n + r.cents, 0);
  const visits = i.visitsMix.reduce((n, r) => n + r.visits, 0);
  return (
    <>
      {i.highlights.length ? (
        <section className="panel">
          <h2>Lo que dicen los números</h2>
          <ul className="highlights">
            {i.highlights.map((h) => <li key={h}><Lightbulb aria-hidden /><span>{h}</span></li>)}
          </ul>
        </section>
      ) : null}
      <div className="chart-grid two">
        <section className="panel chart-panel">
          <h2>Ingresos del mes</h2>
          {income ? <Donut rows={i.incomeMix.map((r) => ({ label: r.label, value: r.cents }))} format={mxn} center={compact(income)} ariaLabel="Ingresos del mes por fuente" /> : <p className="muted chart-note">Todavía no hay ingresos registrados este mes.</p>}
        </section>
        <section className="panel chart-panel">
          <h2>Gastos del mes</h2>
          {spent ? <Donut rows={i.expenseMix.map((r) => ({ label: r.label, value: r.cents }))} format={mxn} center={compact(spent)} ariaLabel="Gastos del mes por tipo" /> : <p className="muted chart-note">Todavía no hay gastos registrados este mes.</p>}
        </section>
        <section className="panel chart-panel">
          <div className="chart-head"><h2>Visitas por día</h2><Legend series={WEEK_SERIES} /></div>
          <BarChart
            ariaLabel="Visitas por día, últimos 14 días"
            data={i.week.map((d, n) => ({ label: dayLabel(d.date), values: n < 7 ? { before: d.visits, now: 0 } : { before: 0, now: d.visits } }))}
            series={WEEK_SERIES}
            height={170}
          />
          <p className="muted chart-note">{i.thisWeek} en los últimos 7 días · {i.lastWeek} en los 7 anteriores</p>
        </section>
        <section className="panel chart-panel">
          <h2>Ocupación por horario</h2>
          {i.occupancy.length ? (
            <>
              <HBars rows={i.occupancy.map((o) => ({ label: o.label, value: o.avg, note: `${o.classes} ${o.classes === 1 ? "clase" : "clases"}` }))} valueLabel={(v) => `${v} de ${i.beds}`} />
              <p className="muted chart-note">Lugares reservados en promedio, últimos 30 días.</p>
            </>
          ) : <p className="muted chart-note">Sin clases registradas con personas en los últimos 30 días.</p>}
        </section>
        <section className="panel chart-panel">
          <h2>Visitas del mes por plataforma</h2>
          {visits ? <Donut rows={i.visitsMix.map((r) => ({ label: r.label, value: r.visits }))} format={String} center={String(visits)} ariaLabel="Visitas del mes por plataforma" /> : <p className="muted chart-note">Sin visitas este mes.</p>}
        </section>
        {i.winBack.count ? (
          <section className="panel chart-panel">
            <h2>Por regresar</h2>
            <p><strong>{i.winBack.count}</strong> {i.winBack.count === 1 ? "clienta vino" : "clientas vinieron"} entre hace 30 y 60 días y no ha{i.winBack.count === 1 ? "" : "n"} vuelto.</p>
            <p className="muted chart-note">{i.winBack.names.join(", ")}{i.winBack.count > i.winBack.names.length ? ` y ${i.winBack.count - i.winBack.names.length} más` : ""}</p>
            <a className="button small ghost" href="/admin/clientas">Ver clientas</a>
          </section>
        ) : null}
      </div>
    </>
  );
}

export function Alerts({ alerts, max, onDone }: { alerts: HomeAlert[]; max?: number; onDone?: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const shown = max ? alerts.slice(0, max) : alerts;
  const run = async (a: HomeAlert) => {
    setBusy(a.post!);
    try {
      await api(a.post!, { method: "POST", body: {} });
      toast("Listo, marcado como pagado");
      onDone?.();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(null);
    }
  };
  if (!shown.length) return null;
  return (
    <ul className="alerts" aria-label="Avisos">
      {shown.map((a, i) => (
        <li key={i} className={`alert-row ${a.tone}`}>
          <span>{a.text}</span>
          {a.post ? (
            <button className="small" disabled={busy === a.post} onClick={() => run(a)}>{a.action}</button>
          ) : (
            <a className="button small" href={a.href}>{a.action}</a>
          )}
        </li>
      ))}
    </ul>
  );
}

// The sale screen shows one thing only: classes that already happened and
// still need their head count. Everything else lives on the home screen.
export function StaffAlerts() {
  const [alerts, setAlerts] = useState<HomeAlert[]>([]);
  const load = useCallback(() => {
    api<HomeData>("/staff/home").then((d) => setAlerts(d.alerts.filter((a) => a.href === "/staff/clases"))).catch(() => {});
  }, []);
  useEffect(load, [load]);
  useRefreshOnReturn(load);
  return <Alerts alerts={alerts} max={1} />;
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
};

export default function Home({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [d, setD] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { api<HomeData>("/staff/home").then(setD).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  useRefreshOnReturn(load);
  const monthLabel = d?.finance ? new Date(`${d.finance.month}-15T12:00:00`).toLocaleDateString("es-MX", { month: "long" }) : "";

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>{greeting()}{user.firstName ? `, ${user.firstName}` : ""}</h1>
          <p className="muted">{((d) => d.charAt(0).toUpperCase() + d.slice(1))(new Date().toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" }))}</p>
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!d && !error ? <Loading /> : null}
      {d ? (
        <div className="home-grid">
          <div className="home-main">
            {d.alerts.length ? <h2 className="tag section-title urgent-head">Acciones urgentes · {d.alerts.length}</h2> : null}
            <Alerts alerts={d.alerts} onDone={load} />
            {!d.alerts.length ? <p className="all-clear"><CircleCheck className="inline-icon" aria-hidden /> Todo al día: no hay pendientes.</p> : null}

            <h2 className="tag section-title">Hoy</h2>
            <div className="kpis">
              <a className="kpi link-card" href="/staff/hoy"><span className="tag">Ventas de hoy</span><strong>{mxn(d.sales.cents)}</strong><span className="muted">{d.sales.sales} {d.sales.sales === 1 ? "ticket" : "tickets"}</span></a>
              <a className={d.classes.overdue ? "kpi link-card due" : "kpi link-card"} href="/staff/clases">
                <span className="tag">Clases de hoy</span>
                <strong>{d.classes.recorded}/{d.classes.scheduled}</strong>
                <span className="muted">{d.classes.scheduled ? (d.classes.overdue ? `${d.classes.overdue} sin registrar` : "registradas") : "Sin horario cargado"}</span>
              </a>
            </div>

            {d.finance ? (
              <>
                <h2 className="tag section-title">Este mes · {monthLabel}</h2>
                <div className="kpis">
                  <a className={d.finance.result >= 0 ? "kpi feature link-card" : "kpi feature negative link-card"} href="/admin/finanzas">
                    <span className="tag">Resultado</span><strong>{mxn(d.finance.result)}</strong><span className="muted">Ingresos menos gastos registrados</span>
                  </a>
                  <a className="kpi link-card" href="/admin/finanzas/ingresos"><span className="tag">Ingresos</span><strong>{mxn(d.finance.income)}</strong><span className="muted">Plataformas, Front Desk y otros</span></a>
                  <a className="kpi link-card" href="/admin/finanzas/gastos"><span className="tag">Gastos</span><strong>{mxn(d.finance.expenses)}</strong><span className="muted">{d.finance.fixedPending.length ? `${d.finance.fixedPending.length} fijos por pagar` : "Fijos al día"}</span></a>
                  <a className={d.finance.owed ? "kpi link-card due" : "kpi link-card"} href="/admin/pagos"><span className="tag">Por pagar a maestras</span><strong>{mxn(d.finance.owed)}</strong><span className="muted">{d.finance.owed ? "Toca para pagar" : "Al corriente"}</span></a>
                </div>
              </>
            ) : null}
            {d.insights ? <HomeCharts i={d.insights} /> : null}
          </div>
          <aside className="home-side">
            <ClientInsights />
          </aside>
        </div>
      ) : null}
    </main>
  );
}
