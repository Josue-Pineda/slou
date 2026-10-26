import { useCallback, useEffect, useState } from "react";
import { api, errorText, mxn, type User } from "./api";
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
        <>
          <Alerts alerts={d.alerts} onDone={load} />
          {!d.alerts.length ? <p className="all-clear">✓ Todo al día: no hay pendientes.</p> : null}

          <ClientInsights />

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
                <a className="kpi link-card" href="/admin/finanzas/ingresos"><span className="tag">Ingresos</span><strong>{mxn(d.finance.income)}</strong><span className="muted">Plataformas, mostrador y otros</span></a>
                <a className="kpi link-card" href="/admin/finanzas/gastos"><span className="tag">Gastos</span><strong>{mxn(d.finance.expenses)}</strong><span className="muted">{d.finance.fixedPending.length ? `${d.finance.fixedPending.length} fijos por pagar` : "Fijos al día"}</span></a>
                <a className={d.finance.owed ? "kpi link-card due" : "kpi link-card"} href="/admin/pagos"><span className="tag">Por pagar a maestras</span><strong>{mxn(d.finance.owed)}</strong><span className="muted">{d.finance.owed ? "Toca para pagar" : "Al corriente"}</span></a>
              </div>
            </>
          ) : null}

          <h2 className="tag section-title">Accesos rápidos</h2>
          <div className="quick">
            <a className="button primary" href="/staff">Nueva venta</a>
            <a className="button primary" href="/admin/pagos">Pagar maestras</a>
            <a className="button" href="/staff/clases">Registrar clases</a>
            <a className="button" href="/admin/finanzas/gastos">Registrar gasto</a>
            <a className="button" href="/admin/finanzas/ingresos">Registrar ingreso</a>
            <a className="button ghost" href="/admin/ventas">Estadísticas</a>
          </div>
        </>
      ) : null}
    </main>
  );
}
