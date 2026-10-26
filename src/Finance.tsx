import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorText, mxn, pesos, type User } from "./api";
import { BarChart, HBars, Legend, type Series } from "./Charts";
import { Empty, Loading, Modal, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";

// Studio bookkeeping, replacing the "Pagos maestras" spreadsheet. Four views
// share one month: Resumen (income statement), Maestras, Ingresos, Gastos.

type Section = "resumen" | "maestras" | "ingresos" | "gastos";
const SECTIONS: { key: Section; label: string; href: string }[] = [
  { key: "resumen", label: "Resumen", href: "/admin/finanzas" },
  { key: "maestras", label: "Maestras", href: "/admin/finanzas/maestras" },
  { key: "ingresos", label: "Ingresos", href: "/admin/finanzas/ingresos" },
  { key: "gastos", label: "Gastos", href: "/admin/finanzas/gastos" },
];

const todayLocal = () => new Date().toLocaleDateString("en-CA");
const shift = (m: string, by: number) => {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthName = (m: string, opts: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" }) =>
  new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString("es-MX", opts);
const Cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shortMonth = (m: string) => monthName(m, { month: "short" }).replace(".", "");
// The day a new record defaults to: today inside the current month, the last day of a past one.
const defaultDay = (m: string) => {
  const t = todayLocal();
  if (t.startsWith(m)) return t;
  const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0);
  return last.toLocaleDateString("en-CA");
};
const dayLabel = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" }) : "—");
const pesosAxis = (v: number) => (v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`);
const money = (cents: number) => mxn(cents);
const centsOrNull = (s: string) => (s.trim() ? pesos(s) : null);
const METHOD: Record<string, string> = { cash: "Efectivo", transfer: "Transferencia" };

function useMonth(): [string, (m: string) => void] {
  const read = () => {
    const m = new URLSearchParams(location.search).get("mes");
    return m && /^\d{4}-\d{2}$/.test(m) ? m : todayLocal().slice(0, 7);
  };
  const [month, setMonth] = useState(read);
  const set = (m: string) => {
    const url = new URL(location.href);
    url.searchParams.set("mes", m);
    history.replaceState(null, "", url);
    setMonth(m);
  };
  return [month, set];
}

function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!path) return;
    setError(null);
    api<T>(path).then(setData).catch((e) => setError(errorText(e)));
  }, [path]);
  useEffect(load, [load]);
  useRefreshOnReturn(load);
  return { data, error, reload: load };
}

// Voids a row right away and offers "Deshacer" instead of asking first:
// faster on the iPad, and a slip of the finger costs one tap to fix.
function useVoid() {
  const toast = useToast();
  return async (base: string, label: string, reload: () => void) => {
    try {
      await api(`${base}/void`, { method: "POST" });
      reload();
      toast(label, "ok", { label: "Deshacer", run: () => api(`${base}/restore`, { method: "POST" }).then(reload).catch((e) => toast(errorText(e), "error")) });
    } catch (e) {
      toast(errorText(e), "error");
    }
  };
}

// Runs a write, toasts, and reloads; errors stay in a toast.
function useAction() {
  const toast = useToast();
  return async (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    try {
      await fn();
      toast(ok);
      after?.();
      return true;
    } catch (e) {
      toast(errorText(e), "error");
      return false;
    }
  };
}

export default function Finance({ user, onLogout, section }: { user: User; onLogout: () => void; section: Section }) {
  const [month, setMonth] = useMonth();
  const isCurrent = month === todayLocal().slice(0, 7);
  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Finanzas</h1>
        <div className="month-pick" aria-label="Mes">
          <button className="small ghost" onClick={() => setMonth(shift(month, -1))} aria-label="Mes anterior">‹</button>
          <strong>{Cap(monthName(month))}</strong>
          <button className="small ghost" onClick={() => setMonth(shift(month, 1))} aria-label="Mes siguiente" disabled={isCurrent}>›</button>
        </div>
      </div>
      <nav className="subtabs" aria-label="Finanzas">
        {SECTIONS.map((s) => (
          <a key={s.key} href={`${s.href}?mes=${month}`} className={s.key === section ? "chip on" : "chip"} aria-current={s.key === section ? "page" : undefined}>{s.label}</a>
        ))}
      </nav>
      {section === "resumen" ? <Summary month={month} /> : null}
      {section === "maestras" ? <Teachers month={month} /> : null}
      {section === "ingresos" ? <Income month={month} /> : null}
      {section === "gastos" ? <Expenses month={month} /> : null}
    </main>
  );
}

// ---------------------------------------------------------------- Resumen

interface SummaryData {
  income: { platforms: number; counter: number; other: number; total: number; platforms_detail: { name: string; cents: number; visits: number | null }[]; other_detail: { name: string; cents: number }[]; counter_detail: { category: string; cents: number; units: number }[] };
  expenses: { teachers: number; fixed: number; variable: number; total: number; teachers_detail: { name: string; cents: number }[]; fixed_detail: { concept: string; cents: number }[]; variable_detail: { category: string; cents: number }[] };
  result: number;
  margin: number | null;
  earnedByTeacher: { name: string; classes: number; people: number; cents: number }[];
  teachersOwedCents: number;
  partnerSavings: { name: string; classes: number; cents: number }[];
  groups: { grp: string; classes: number; people: number; cents: number }[];
  clients: { id: string; name: string; rateCents: number; classes: number; people: number; teacherCents: number; receivedCents: number; expectedCents: number; marginCents: number }[];
  paidFrom: { account: string; cents: number }[];
  trend: { month: string; platforms: number; counter: number; other: number; teachers: number; fixed: number; variable: number; income: number; expenses: number; result: number }[];
}

const COUNTER_LABEL: Record<string, string> = { smoothie: "Smoothies", merch: "Tienda", other: "Otros" };
const IN_SERIES: Series[] = [
  { key: "platforms", label: "Plataformas", color: "var(--ink)" },
  { key: "counter", label: "Mostrador", color: "var(--cup)" },
  { key: "other", label: "Otros", color: "var(--ink-soft)" },
];
const OUT_SERIES: Series[] = [
  { key: "teachers", label: "Maestras", color: "var(--cup-dark)" },
  { key: "fixed", label: "Fijos", color: "var(--ink)" },
  { key: "variable", label: "Variables", color: "#cdb8a5" },
];

function Summary({ month }: { month: string }) {
  const { data: d, error } = useLoad<SummaryData>(`/admin/finance/summary?month=${month}`);
  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  const empty = d.income.total === 0 && d.expenses.total === 0;
  const trend = d.trend.filter((t, i) => i >= d.trend.findIndex((x) => x.income || x.expenses) || i >= 6);
  const pesosOf = (rows: typeof trend, keys: string[]) => rows.map((t) => ({ label: shortMonth(t.month), values: Object.fromEntries(keys.map((k) => [k, Math.round((t as unknown as Record<string, number>)[k] / 100)])) }));

  return (
    <>
      <div className="kpis">
        <div className={d.result >= 0 ? "kpi feature" : "kpi feature negative"}>
          <span className="tag">Resultado del mes</span>
          <strong>{money(d.result)}</strong>
          <span className="muted">{d.margin === null ? "Sin ingresos registrados" : `${d.margin}% de los ingresos`}</span>
        </div>
        <div className="kpi"><span className="tag">Ingresos</span><strong>{money(d.income.total)}</strong><span className="muted">{pctOf(d.income.platforms, d.income.total)} de plataformas</span></div>
        <div className="kpi"><span className="tag">Gastos</span><strong>{money(d.expenses.total)}</strong><span className="muted">{pctOf(d.expenses.teachers, d.expenses.total)} en maestras</span></div>
        <div className="kpi"><span className="tag">Por pagar a maestras</span><strong>{money(Math.max(0, d.teachersOwedCents))}</strong><span className="muted">Clases dadas que aún no se pagan</span></div>
      </div>

      {empty ? (
        <Empty title={`Aún no hay movimientos en ${monthName(month, { month: "long" })}`}>
          Empieza por <a href={`/admin/finanzas/ingresos?mes=${month}`}>Ingresos</a> (lo que pagaron las plataformas), luego <a href={`/admin/finanzas/maestras?mes=${month}`}>Maestras</a> y <a href={`/admin/finanzas/gastos?mes=${month}`}>Gastos</a>.
        </Empty>
      ) : (
        <section className="panel statement">
          <h2>Estado de resultados · {monthName(month)}</h2>
          <table className="data statement-table">
            <tbody>
              <tr className="group"><th colSpan={2}>Ingresos</th></tr>
              {d.income.platforms_detail.map((r) => <Line key={r.name} label={r.name} cents={r.cents} note={r.visits ? `${r.visits} visitas` : undefined} />)}
              {d.income.counter_detail.map((r) => <Line key={r.category} label={`Mostrador · ${COUNTER_LABEL[r.category] ?? r.category}`} cents={r.cents} note={`${r.units} pzas`} />)}
              {d.income.other_detail.map((r) => <Line key={r.name} label={r.name} cents={r.cents} />)}
              <tr className="subtotal"><td>Total ingresos</td><td className="num">{money(d.income.total)}</td></tr>

              <tr className="group"><th colSpan={2}>Gastos</th></tr>
              {d.expenses.teachers_detail.length ? <Line label="Sueldos de maestras" cents={-d.expenses.teachers} strong /> : null}
              {d.expenses.teachers_detail.map((r) => <Line key={r.name} label={r.name} cents={-r.cents} indent />)}
              {d.expenses.fixed_detail.length ? <Line label="Gastos fijos" cents={-d.expenses.fixed} strong /> : null}
              {d.expenses.fixed_detail.map((r) => <Line key={r.concept} label={r.concept} cents={-r.cents} indent />)}
              {d.expenses.variable_detail.length ? <Line label="Gastos variables" cents={-d.expenses.variable} strong /> : null}
              {d.expenses.variable_detail.map((r) => <Line key={r.category} label={r.category} cents={-r.cents} indent />)}
              <tr className="subtotal"><td>Total gastos</td><td className="num">{money(-d.expenses.total)}</td></tr>

              <tr className={d.result >= 0 ? "result" : "result negative"}><td>Resultado</td><td className="num">{money(d.result)}</td></tr>
            </tbody>
          </table>
          {d.partnerSavings.length ? (
            <div className="savings">
              <span className="tag">Ahorro por clases de socias</span>
              {d.partnerSavings.map((r) => (
                <p key={r.name}><strong>{money(r.cents)}</strong> · {r.name} dio {r.classes} {r.classes === 1 ? "clase" : "clases"} sin cobrar. Si cobrara como las demás, el resultado sería <strong>{money(d.result - r.cents)}</strong>.</p>
              ))}
            </div>
          ) : null}
          <p className="muted hint">Sueldos = lo que se pagó en el mes. Las ventas del mostrador se suman solas desde Nueva venta.</p>
        </section>
      )}

      <TeacherDetail month={month} income={d.income.total} />

      {d.clients.map((k) => (
        <section key={k.id} className="panel">
          <h2>Convenio {k.name} · {monthName(month, { month: "long" })}</h2>
          <div className="kpis">
            <div className="kpi"><span className="tag">Clases dadas</span><strong>{k.classes}</strong><span className="muted">{k.people} asistencias · {money(k.rateCents)} por clase</span></div>
            <div className="kpi"><span className="tag">Cobro</span><strong>{money(k.receivedCents || k.expectedCents)}</strong>
              <span className="muted">{k.receivedCents ? (k.receivedCents === k.expectedCents ? "registrado, cuadra con las clases" : `registrado · por clases serían ${money(k.expectedCents)}`) : "esperado, aún sin registrar"}</span></div>
            <div className="kpi"><span className="tag">Costo maestra</span><strong>{money(k.teacherCents)}</strong><span className="muted">{k.classes ? `${money(Math.round(k.teacherCents / k.classes))} por clase` : "sin clases"}</span></div>
            <div className={k.marginCents >= 0 ? "kpi feature" : "kpi feature negative"}><span className="tag">Margen del convenio</span><strong>{money(k.marginCents)}</strong>
              <span className="muted">{(k.receivedCents || k.expectedCents) ? `${Math.round((k.marginCents / (k.receivedCents || k.expectedCents)) * 100)}% de lo que paga` : "—"}</span></div>
          </div>
        </section>
      ))}

      {d.groups.length > 1 ? (
        <section className="panel">
          <h2>Costo por alumna por grupo</h2>
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Grupo</th><th className="num">Clases</th><th className="num">Asistencias</th><th className="num">Promedio</th><th className="num">Costo maestras</th><th className="num">Costo por alumna</th></tr></thead>
              <tbody>
                {d.groups.map((g) => (
                  <tr key={g.grp}>
                    <td>{g.grp}</td><td className="num">{g.classes}</td><td className="num">{g.people}</td>
                    <td className="num">{g.classes ? (g.people / g.classes).toFixed(1) : "—"}</td>
                    <td className="num">{money(g.cents)}</td><td className="num">{g.people ? money(Math.round(g.cents / g.people)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted hint">Las alumnas de cada grupo no se mezclan: las de Koltin solo toman sus clases.</p>
        </section>
      ) : null}

      <div className="chart-grid two">
        <section className="panel chart-panel">
          <div className="chart-head"><h2>Ingresos por mes</h2><Legend series={IN_SERIES} /></div>
          <BarChart ariaLabel="Ingresos por mes" data={pesosOf(trend, ["platforms", "counter", "other"])} series={IN_SERIES} format={pesosAxis} height={190} />
        </section>
        <section className="panel chart-panel">
          <div className="chart-head"><h2>Gastos por mes</h2><Legend series={OUT_SERIES} /></div>
          <BarChart ariaLabel="Gastos por mes" data={pesosOf(trend, ["teachers", "fixed", "variable"])} series={OUT_SERIES} format={pesosAxis} height={190} />
        </section>
      </div>

      <section className="panel">
        <h2>Resultado mes a mes</h2>
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr><th>Mes</th><th className="num">Ingresos</th><th className="num">Gastos</th><th className="num">Resultado</th></tr></thead>
            <tbody>
              {[...trend].reverse().filter((t) => t.income || t.expenses).map((t) => (
                <tr key={t.month} className={t.month === month ? "on" : ""}>
                  <td><a href={`/admin/finanzas?mes=${t.month}`}>{Cap(monthName(t.month))}</a></td>
                  <td className="num">{money(t.income)}</td>
                  <td className="num">{money(t.expenses)}</td>
                  <td className={t.result < 0 ? "num neg" : "num"}>{money(t.result)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="chart-grid">
        <section className="panel chart-panel">
          <h2>Ingresos por plataforma</h2>
          {d.income.platforms_detail.length ? <HBars rows={d.income.platforms_detail.map((r) => ({ label: r.name, value: r.cents }))} valueLabel={money} /> : <p className="muted">Sin ingresos de plataformas este mes.</p>}
        </section>

        <section className="panel chart-panel">
          <h2>¿De qué cuenta salió?</h2>
          {d.paidFrom.length ? <HBars rows={d.paidFrom.map((r) => ({ label: r.account, value: r.cents }))} valueLabel={money} /> : <p className="muted">Sin pagos este mes.</p>}
          <p className="muted hint">Si no es SLOU, alguien lo pagó de su bolsa.</p>
        </section>
      </div>
    </>
  );
}

// The analysis that used to crowd the teacher cards: what each teacher's classes
// generated, what was paid, what is pending, and the cost per student.
function TeacherDetail({ month, income }: { month: string; income: number }) {
  const { data } = useLoad<{ teachers: Teacher[] }>(`/admin/finance/teachers?month=${month}`);
  if (!data) return null;
  const rows = data.teachers.filter((t) => t.classes || t.paidCents || t.owedCents > 0);
  if (!rows.length) return null;
  const tot = rows.reduce((a, t) => ({ classes: a.classes + t.classes, people: a.people + t.people, earned: a.earned + t.earnedCents, paid: a.paid + t.paidCents, owed: a.owed + Math.max(0, t.owedCents), saved: a.saved + (t.savedCents ?? 0) }), { classes: 0, people: 0, earned: 0, paid: 0, owed: 0, saved: 0 });
  const perStudent = (cents: number, people: number) => (people ? money(Math.round(cents / people)) : "—");
  return (
    <section className="panel">
      <h2>Maestras a detalle</h2>
      <div className="table-wrap">
        <table className="data compact">
          <thead><tr><th>Maestra</th><th className="num">Clases</th><th className="num">Alumnas</th><th className="num">Por sus clases</th><th className="num">Pagado</th><th className="num">Por pagar</th><th className="num">Costo por alumna</th></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td>{t.name}{t.savedCents !== null ? <span className="muted block">socia · ahorro {money(t.savedCents)}</span> : null}</td>
                <td className="num">{t.classes}</td>
                <td className="num">{t.people}{t.classes ? <span className="muted"> · {(t.people / t.classes).toFixed(1)}</span> : null}</td>
                <td className="num">{money(t.earnedCents)}</td>
                <td className="num">{money(t.paidCents)}</td>
                <td className={t.owedCents > 0 ? "num neg" : "num"}>{t.savedCents !== null ? "—" : money(Math.max(0, t.owedCents))}</td>
                <td className="num">{perStudent(t.earnedCents, t.people)}</td>
              </tr>
            ))}
            <tr className="subtotal">
              <td>Total</td><td className="num">{tot.classes}</td><td className="num">{tot.people}</td><td className="num">{money(tot.earned)}</td>
              <td className="num">{money(tot.paid)}</td><td className="num">{money(tot.owed)}</td><td className="num">{perStudent(tot.earned, tot.people)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted hint">
        “Por sus clases” es lo que generaron las clases del mes; “Pagado” es lo que salió de caja (lo que usa el estado de resultados).
        {income ? <> Las clases del mes cuestan el <strong>{Math.round((tot.earned / income) * 100)}%</strong> de los ingresos.</> : null}
        {tot.saved ? <> Las socias ahorraron <strong>{money(tot.saved)}</strong>.</> : null}
      </p>
    </section>
  );
}

const pctOf = (part: number, whole: number) => `${whole ? Math.round((part / whole) * 100) : 0}%`;
function Line({ label, cents, note, strong, indent }: { label: string; cents: number; note?: string; strong?: boolean; indent?: boolean }) {
  return (
    <tr className={strong ? "strong" : indent ? "indent" : ""}>
      <td>{label}{note ? <span className="muted"> · {note}</span> : null}</td>
      <td className="num">{money(cents)}</td>
    </tr>
  );
}

// ---------------------------------------------------------------- Maestras

type Scheme = "per_class_tiered" | "per_class_flat" | "weekly_fixed";
interface Teacher { id: string; name: string; scheme: Scheme; rateCents: number | null; active: number; balanceFrom: string; savedCents: number | null; savedAllCents: number | null; classes: number; people: number; earnedCents: number; paidCents: number; owedCents: number }
interface Tier { minPeople: number; rateCents: number }
interface ClassRow { id: string; teacherId: string; teacher: string; date: string; time: string | null; people: number | null; cancelled?: number; payCents: number; note: string | null; voidedAt: string | null }
interface PaymentRow { id: string; teacherId: string; teacher: string; date: string; amountCents: number; method: string; paidFrom: string; note: string | null; voidedAt: string | null }

const SCHEME_LABEL: Record<Scheme, string> = { per_class_tiered: "Por clase, según asistencia", per_class_flat: "Tarifa fija por clase", weekly_fixed: "Sueldo fijo semanal" };
const isUnpaid = (t: { scheme: Scheme; rateCents: number | null }) => t.scheme === "per_class_flat" && !t.rateCents;
const schemeText = (t: { scheme: Scheme; rateCents: number | null }) =>
  t.scheme === "per_class_tiered" ? SCHEME_LABEL.per_class_tiered : isUnpaid(t) ? "Socia · sin pago por clase" : `${SCHEME_LABEL[t.scheme]} · ${money(t.rateCents ?? 0)}`;
// What the form offers: the three real schemes plus "partner, no pay" (a flat $0 rate).
type FormScheme = Scheme | "unpaid";
const FORM_SCHEMES: { key: FormScheme; label: string }[] = [
  { key: "per_class_tiered", label: "Por asistencia" },
  { key: "per_class_flat", label: "Fijo por clase" },
  { key: "weekly_fixed", label: "Sueldo semanal" },
  { key: "unpaid", label: "Socia, sin pago" },
];
const tierFor = (tiers: Tier[], people: number) => [...tiers].sort((a, b) => b.minPeople - a.minPeople).find((t) => t.minPeople <= people)?.rateCents ?? 0;
const tierText = (tiers: Tier[]) =>
  tiers.map((t, i) => {
    const next = tiers[i + 1];
    const range = t.minPeople === 0 && next?.minPeople === 1 ? "0 personas" : next ? `${t.minPeople}–${next.minPeople - 1}` : `${t.minPeople} o más`;
    return `${range}: ${money(t.rateCents)}`;
  }).join(" · ");

function Teachers({ month }: { month: string }) {
  const voidRow = useVoid();
  const t = useLoad<{ teachers: Teacher[]; tiers: Tier[]; accounts: string[] }>(`/admin/finance/teachers?month=${month}`);
  const k = useLoad<{ classes: ClassRow[] }>(`/admin/finance/classes?month=${month}`);
  const p = useLoad<{ payments: PaymentRow[] }>(`/admin/finance/payments?month=${month}`);
  const [modal, setModal] = useState<null | { kind: "class" | "pay" | "teacher" | "tiers" | "schedule"; teacher?: Teacher }>(null);
  const reload = () => { t.reload(); k.reload(); p.reload(); };

  if (t.error) return <p className="error">{t.error}</p>;
  if (!t.data) return <Loading />;
  const teachers = t.data.teachers;
  const active = teachers.filter((x) => x.active);
  const totals = active.reduce((a, x) => ({ earned: a.earned + x.earnedCents, paid: a.paid + x.paidCents, owed: a.owed + Math.max(0, x.owedCents), classes: a.classes + x.classes }), { earned: 0, paid: 0, owed: 0, classes: 0 });

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "class" })} disabled={!active.length}>Registrar clase</button>
        <a className="button" href="/admin/pagos">Pagar maestras</a>
        <button className="ghost small" onClick={() => setModal({ kind: "teacher" })}>Agregar maestra</button>
        <button onClick={() => setModal({ kind: "schedule" })} disabled={!active.length}>Horario semanal</button>
        <button className="ghost small" onClick={() => setModal({ kind: "tiers" })}>Tarifa por asistencia</button>
      </div>

      <div className="kpis">
        <div className="kpi feature"><span className="tag">Pagado a maestras en {monthName(month, { month: "long" })}</span><strong>{money(totals.paid)}</strong><span className="muted">{totals.classes} clases registradas</span></div>
        <div className="kpi"><span className="tag">Por pagar</span><strong>{money(totals.owed)}</strong><span className="muted">Clases dadas que aún no se pagan</span></div>
      </div>

      {!teachers.length ? (
        <Empty title="Aún no hay maestras">Agrega a cada maestra con su forma de pago. Luego registra sus clases y sus pagos.</Empty>
      ) : (
        <div className="teacher-grid">
          {teachers.map((x) => (
            <article key={x.id} className={x.active ? "panel teacher" : "panel teacher off"}>
              <header>
                <h2>{x.name}</h2>
                <button className="link" onClick={() => setModal({ kind: "teacher", teacher: x })}>Editar</button>
              </header>
              <p className="muted small-note">{schemeText(x)}{!x.active ? " · inactiva" : ""}</p>
              {x.savedCents !== null ? (
                <div className="paid-big saved">
                  <span className="tag">Ahorro este mes</span>
                  <strong>{money(x.savedCents)}</strong>
                  <span className="muted">{x.classes} {x.classes === 1 ? "clase" : "clases"} sin cobrar</span>
                </div>
              ) : (
                <div className="paid-big">
                  <span className="tag">Pagado en {monthName(month, { month: "long" })}</span>
                  <strong>{money(x.paidCents)}</strong>
                  <span className="muted">
                    {x.classes} {x.classes === 1 ? "clase" : "clases"}
                    {x.owedCents > 0 ? <> · <span className="due-text">por pagar {money(x.owedCents)}</span></> : x.classes ? " · al corriente" : ""}
                  </span>
                </div>
              )}
              {x.active ? (
                <div className="card-actions">
                  <button onClick={() => setModal({ kind: "class", teacher: x })}>+ Clase</button>
                  {x.savedCents === null ? <button className="primary" onClick={() => setModal({ kind: "pay", teacher: x })}>Registrar pago</button> : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}

      <section className="panel">
        <h2>Clases de {monthName(month, { month: "long" })}</h2>
        {!k.data ? <Loading /> : k.data.classes.length === 0 ? <p className="muted">Sin clases registradas.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Día</th><th>Hora</th><th>Maestra</th><th className="num">Personas</th><th className="num">Pago</th><th /></tr></thead>
              <tbody>
                {k.data.classes.map((r) => (
                  <tr key={r.id} className={r.voidedAt ? "voided" : ""}>
                    <td>{dayLabel(r.date)}</td><td>{r.time ?? "—"}</td><td>{r.teacher}</td>
                    <td className="num">{r.cancelled ? <span className="muted">Cancelada</span> : r.people ?? "—"}</td><td className="num">{money(r.payCents)}</td>
                    <td>{r.voidedAt ? <span className="muted">Anulada</span> : <button className="link" onClick={() => voidRow(`/admin/finance/classes/${r.id}`, "Clase anulada", reload)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Pagos de {monthName(month, { month: "long" })}</h2>
        {!p.data ? <Loading /> : p.data.payments.length === 0 ? <p className="muted">Sin pagos registrados.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Día</th><th>Maestra</th><th className="num">Monto</th><th>Forma</th><th>Salió de</th><th /></tr></thead>
              <tbody>
                {p.data.payments.map((r) => (
                  <tr key={r.id} className={r.voidedAt ? "voided" : ""}>
                    <td>{dayLabel(r.date)}</td><td>{r.teacher}{r.note ? <span className="muted block">{r.note}</span> : null}</td>
                    <td className="num">{money(r.amountCents)}</td><td>{METHOD[r.method]}</td><td>{r.paidFrom}</td>
                    <td>{r.voidedAt ? <span className="muted">Anulado</span> : <button className="link" onClick={() => voidRow(`/admin/finance/payments/${r.id}`, "Pago anulado", reload)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal?.kind === "class" ? <ClassForm month={month} teachers={active} tiers={t.data.tiers} initial={modal.teacher} onClose={() => setModal(null)} onSaved={reload} /> : null}
      {modal?.kind === "pay" ? <PayForm month={month} teachers={active} accounts={t.data.accounts} initial={modal.teacher} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
      {modal?.kind === "teacher" ? <TeacherForm teacher={modal.teacher} tiers={t.data.tiers} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
      {modal?.kind === "schedule" ? <ScheduleForm teachers={active} onClose={() => setModal(null)} /> : null}
      {modal?.kind === "tiers" ? <TiersForm tiers={t.data.tiers} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
    </>
  );
}

// Stays open after saving so reception can log a whole day of classes in a row.
function ClassForm({ month, teachers, tiers, initial, onClose, onSaved }: { month: string; teachers: Teacher[]; tiers: Tier[]; initial?: Teacher; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ teacherId: initial?.id ?? teachers[0]?.id ?? "", date: defaultDay(month), time: "", people: "", cancelled: false });
  const [log, setLog] = useState<string[]>([]);
  const teacher = teachers.find((x) => x.id === f.teacherId);
  const people = f.people === "" ? null : Number(f.people);
  const preview = !teacher ? null
    : f.cancelled ? 0
    : teacher.scheme === "per_class_tiered" ? (people === null ? null : tierFor(tiers, people))
    : teacher.scheme === "per_class_flat" ? teacher.rateCents
    : null;
  // Without a head count yet (a class ahead of time, or one whose count comes later) it is
  // scheduled for that day instead: it shows in Clases, where the count is recorded.
  const plan = !f.cancelled && (f.date > todayLocal() || people === null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(
      () => plan
        ? api("/staff/classes/extra", { method: "POST", body: { teacherId: f.teacherId, date: f.date, time: f.time } })
          .then(() => setLog((l) => [`${teacher?.name} · ${dayLabel(f.date)} ${ampm(f.time)} · agendada, falta registrar personas`, ...l]))
        : api<{ payCents: number }>("/admin/finance/classes", { method: "POST", body: { teacherId: f.teacherId, date: f.date, time: f.time || null, people: f.cancelled ? null : people, cancelled: f.cancelled } })
          .then((r) => setLog((l) => [`${teacher?.name} · ${dayLabel(f.date)} ${f.time} · ${money(r.payCents)}`, ...l])),
      plan ? "Clase agendada" : "Clase registrada",
      () => { setF({ ...f, time: "", people: "", cancelled: false }); onSaved(); },
    );
  };
  return (
    <Modal title="Registrar clase" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <div className="form-row">
          <label><span className="tag">Maestra</span>
            <select value={f.teacherId} onChange={(e) => setF({ ...f, teacherId: e.target.value })}>{teachers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          </label>
          <label><span className="tag">Día</span><input type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        </div>
        <div className="form-row">
          <label><span className="tag">Hora</span>
            <select required={plan} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })}>
              <option value="">—</option>
              {HOURS.map((h) => <option key={h} value={h}>{ampm(h)}</option>)}
            </select>
          </label>
          <label><span className="tag">Personas <span className="muted">· opcional</span></span><input type="number" inputMode="numeric" min={0} max={6} placeholder="Aún no se sabe" disabled={f.cancelled || f.date > todayLocal()} value={f.cancelled || f.date > todayLocal() ? "" : f.people} onChange={(e) => setF({ ...f, people: e.target.value })} /></label>
        </div>
        <label className="toggle"><input type="checkbox" checked={f.cancelled} onChange={(e) => setF({ ...f, cancelled: e.target.checked })} /> Se canceló antes (paga $0)</label>
        <p className="muted hint">
          {teacher ? schemeText(teacher) : ""}
          {plan ? " · Sin personas todavía: se agenda para ese día y aparece en Clases, donde se registra cuántas llegaron." : preview !== null ? <> · Esta clase paga <strong>{money(preview)}</strong></> : teacher?.scheme === "weekly_fixed" ? " · El sueldo se suma una vez por semana, con su primera clase." : teacher?.scheme === "per_class_tiered" ? ` · ${tierText(tiers)}` : ""}
        </p>
        <button type="submit" className="primary">{plan ? "Agendar clase" : "Guardar clase"}</button>
      </form>
      {log.length ? <ul className="changes">{log.map((l, i) => <li key={i}>✓ {l}</li>)}</ul> : null}
    </Modal>
  );
}

// Quick by default: amount and how it was paid. Date, account and note keep
// sensible defaults (today, SLOU) behind "Más detalles".
function PayForm({ month, teachers, accounts, initial, onClose, onSaved }: { month: string; teachers: Teacher[]; accounts: string[]; initial?: Teacher; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const first = initial ?? teachers.find((x) => x.owedCents > 0) ?? teachers[0];
  const owed = (x?: Teacher) => (x && x.owedCents > 0 ? String(x.owedCents / 100) : "");
  const [f, setF] = useState({ teacherId: first?.id ?? "", amount: owed(first), date: defaultDay(month), method: "transfer", paidFrom: accounts[0] ?? "SLOU", note: "" });
  const teacher = teachers.find((x) => x.id === f.teacherId);
  const cents = pesos(f.amount || "0");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/finance/payments", { method: "POST", body: { teacherId: f.teacherId, date: f.date, amountCents: cents, method: f.method, paidFrom: f.paidFrom, note: f.note || null } }), `Pago a ${teacher?.name ?? "la maestra"} registrado`, onSaved);
  };
  return (
    <Modal title={initial ? `Pago a ${initial.name}` : "Registrar pago"} onClose={onClose}>
      <form className="product-form pay-form" onSubmit={submit}>
        {!initial ? (
          <label><span className="tag">Maestra</span>
            <select value={f.teacherId} onChange={(e) => { const x = teachers.find((y) => y.id === e.target.value); setF({ ...f, teacherId: e.target.value, amount: owed(x) }); }}>
              {teachers.filter((x) => x.savedCents === null).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        ) : null}
        <label><span className="tag">Monto</span><input className="amount-input" required inputMode="decimal" placeholder="$0" autoFocus value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        {teacher && teacher.owedCents > 0 && cents !== teacher.owedCents ? (
          <button type="button" className="chip" onClick={() => setF({ ...f, amount: String(teacher.owedCents / 100) })}>Pagar lo pendiente: {money(teacher.owedCents)}</button>
        ) : null}
        <div className="seg kind" role="radiogroup" aria-label="Forma de pago">
          {(["transfer", "cash"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={f.method === m} className={f.method === m ? "on" : ""} onClick={() => setF({ ...f, method: m })}>{METHOD[m]}</button>
          ))}
        </div>
        <details className="more">
          <summary>Más detalles · {f.date === todayLocal() ? "hoy" : dayLabel(f.date)} · {f.paidFrom}</summary>
          <label><span className="tag">Día del pago</span><input type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <AccountField value={f.paidFrom} accounts={accounts} onChange={(v) => setF({ ...f, paidFrom: v })} />
          <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input value={f.note} placeholder="Ej. Semana 2" onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        </details>
        <button type="submit" className="primary big" disabled={!cents}>{cents ? `Registrar ${money(cents)}` : "Escribe el monto"}</button>
      </form>
    </Modal>
  );
}

function AccountField({ value, accounts, onChange }: { value: string; accounts: string[]; onChange: (v: string) => void }) {
  return (
    <label><span className="tag">Salió de la cuenta de</span>
      <input list="accounts" required value={value} onChange={(e) => onChange(e.target.value)} />
      <datalist id="accounts">{accounts.map((a) => <option key={a} value={a} />)}</datalist>
      <span className="muted hint">SLOU, o el nombre de quien lo pagó de su bolsa.</span>
    </label>
  );
}

function TeacherForm({ teacher, tiers, onClose, onSaved }: { teacher?: Teacher; tiers: Tier[]; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ name: teacher?.name ?? "", scheme: (teacher ? (isUnpaid(teacher) ? "unpaid" : teacher.scheme) : "per_class_tiered") as FormScheme, rate: teacher?.rateCents ? String(teacher.rateCents / 100) : "", active: teacher ? !!teacher.active : true, balanceFrom: teacher && teacher.balanceFrom > "0000-01-01" ? teacher.balanceFrom : "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const scheme = f.scheme === "unpaid" ? "per_class_flat" : f.scheme;
    const rateCents = f.scheme === "unpaid" ? 0 : f.scheme === "per_class_tiered" ? null : centsOrNull(f.rate);
    const body = { name: f.name, scheme, rateCents, active: f.active, balanceFrom: f.balanceFrom || "0000-01-01" };
    act(() => (teacher ? api(`/admin/finance/teachers/${teacher.id}`, { method: "PATCH", body }) : api("/admin/finance/teachers", { method: "POST", body })), teacher ? "Cambios guardados" : "Maestra agregada", onSaved);
  };
  return (
    <Modal title={teacher ? `Editar a ${teacher.name}` : "Agregar maestra"} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Nombre</span><input required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="seg kind" role="radiogroup" aria-label="Forma de pago">
          {FORM_SCHEMES.map((s) => (
            <button key={s.key} type="button" role="radio" aria-checked={f.scheme === s.key} className={f.scheme === s.key ? "on" : ""} onClick={() => setF({ ...f, scheme: s.key })}>{s.label}</button>
          ))}
        </div>
        {f.scheme === "per_class_tiered" ? (
          <p className="muted hint">Cada clase paga según cuántas personas llegaron: {tierText(tiers)}.</p>
        ) : f.scheme === "unpaid" ? (
          <p className="muted hint">Sus clases se registran para el horario, la asistencia y las estadísticas, pero pagan $0.</p>
        ) : (
          <label><span className="tag">{f.scheme === "weekly_fixed" ? "Sueldo por semana" : "Pago por clase"}</span><input required inputMode="decimal" placeholder="$" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
        )}
        {f.scheme === "weekly_fixed" ? <p className="muted hint">Se le debe la semana completa en cuanto se registra su primera clase de esa semana (lunes a domingo).</p> : null}
        {teacher ? (
          <>
            <label><span className="tag">Llevar su saldo desde <span className="muted">(opcional)</span></span><input type="date" value={f.balanceFrom} onChange={(e) => setF({ ...f, balanceFrom: e.target.value })} /><span className="muted hint">Las clases y pagos anteriores siguen en los reportes, pero no cuentan para lo que se le debe.</span></label>
            <label className="toggle"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activa</label>
            <p className="muted hint">Un cambio de tarifa aplica a las clases que se registren de aquí en adelante; las ya registradas conservan su pago.</p>
          </>
        ) : null}
        <button type="submit" className="primary">{teacher ? "Guardar" : "Agregar"}</button>
      </form>
    </Modal>
  );
}

const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
// Classes always start on the hour: 6 am to 9 pm.
const HOURS = Array.from({ length: 16 }, (_, i) => `${String(i + 6).padStart(2, "0")}:00`);
interface ScheduleSlot { id: string; teacherId: string; teacher: string; weekday: number; time: string; sourceId: string | null; client: string | null; startsOn: string | null; endsOn: string | null }
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
interface Client { id: string; name: string; classRateCents: number }
const ampm = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

// The weekly timetable that turns into "Clases de hoy" for reception.
function ScheduleForm({ teachers, onClose }: { teachers: Teacher[]; onClose: () => void }) {
  const act = useAction();
  const voidSlot = useAction();
  const { data, reload } = useLoad<{ slots: ScheduleSlot[]; clients: Client[] }>("/admin/finance/schedule");
  const [f, setF] = useState({ teacherId: teachers[0]?.id ?? "", days: [] as number[], hours: [] as string[], sourceId: "" });
  // Empty = the change is for today on. With a date, new classes start that day
  // and removed ones stay until the day before (e.g. the schedule of next month).
  const [from, setFrom] = useState("");
  const clients = data?.clients ?? [];
  // Tapping a slot's group tag cycles Estudio -> each client -> Estudio.
  const cycle = (x: ScheduleSlot) => {
    const order = [null, ...clients.map((c) => c.id)];
    const next = order[(order.indexOf(x.sourceId) + 1) % order.length];
    act(() => api(`/admin/finance/schedule/${x.id}`, { method: "PATCH", body: { sourceId: next } }), next ? `Ahora es clase de ${clients.find((c) => c.id === next)?.name}` : "Ahora es clase del estudio", reload);
  };
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const total = f.days.length * f.hours.length;
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!total) return;
    act(
      () => api("/admin/finance/schedule", { method: "POST", body: { teacherId: f.teacherId, weekdays: f.days, times: f.hours, sourceId: f.sourceId || null, startsOn: from || null } }),
      `${total} ${total === 1 ? "clase agregada" : "clases agregadas"} al horario`,
      () => { setF({ ...f, days: [], hours: [] }); reload(); },
    );
  };
  return (
    <Modal title="Horario semanal" onClose={onClose}>
      <label className="schedule-from"><span className="tag">Cambios a partir de <span className="muted">(vacío = desde hoy)</span></span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <form className="product-form schedule-add" onSubmit={add}>
        <label><span className="tag">Maestra</span>
          <select value={f.teacherId} onChange={(e) => setF({ ...f, teacherId: e.target.value })}>{teachers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>
        <div>
          <div className="pick-head"><span className="tag">Días</span>
            <button type="button" className="link" onClick={() => setF({ ...f, days: [1, 2, 3, 4, 5] })}>Lun a Vie</button>
          </div>
          <div className="day-toggles" role="group" aria-label="Días">
            {WEEKDAYS.map((w, i) => (
              <button key={w} type="button" aria-pressed={f.days.includes(i + 1)} className={f.days.includes(i + 1) ? "chip on" : "chip"} onClick={() => setF({ ...f, days: toggle(f.days, i + 1) })}>{w}</button>
            ))}
          </div>
        </div>
        {clients.length ? (
          <div>
            <span className="tag">Grupo</span>
            <div className="seg kind" role="radiogroup" aria-label="Grupo">
              {[{ id: "", name: "Estudio" }, ...clients].map((g) => (
                <button key={g.id} type="button" role="radio" aria-checked={f.sourceId === g.id} className={f.sourceId === g.id ? "on" : ""} onClick={() => setF({ ...f, sourceId: g.id })}>{g.name}</button>
              ))}
            </div>
          </div>
        ) : null}
        <div>
          <span className="tag">Horas</span>
          <div className="hour-grid" role="group" aria-label="Horas">
            {HOURS.map((h) => (
              <button key={h} type="button" aria-pressed={f.hours.includes(h)} className={f.hours.includes(h) ? "chip on" : "chip"} onClick={() => setF({ ...f, hours: toggle(f.hours, h) })}>{ampm(h)}</button>
            ))}
          </div>
        </div>
        <button type="submit" className="primary" disabled={!total}>
          {total ? `Agregar ${total} ${total === 1 ? "clase" : "clases"} (${f.days.length} ${f.days.length === 1 ? "día" : "días"} × ${f.hours.length} ${f.hours.length === 1 ? "hora" : "horas"})` : "Elige días y horas"}
        </button>
      </form>
      {!data ? <Loading /> : (
        <div className="week">
          {WEEKDAYS.map((w, i) => {
            const slots = data.slots.filter((x) => x.weekday === i + 1);
            return (
              <div key={w} className="week-day">
                <h3 className="tag">{w}</h3>
                {slots.length ? slots.map((x) => (
                  <div key={x.id} className="week-slot">
                    <span><strong>{ampm(x.time)}</strong> {x.teacher}{clients.length ? <> <button type="button" className={x.client ? "client-tag on" : "client-tag"} title="Cambiar grupo" onClick={() => cycle(x)}>{x.client ?? "Estudio"}</button></> : null}
                      {x.startsOn ? <span className="muted small"> desde {shortDay(x.startsOn)}</span> : null}{x.endsOn ? <span className="muted small"> hasta {shortDay(x.endsOn)}</span> : null}</span>
                    <button className="link" aria-label={`Quitar ${x.teacher} ${w} ${ampm(x.time)}`} onClick={() => voidSlot(() => api(`/admin/finance/schedule/${x.id}/remove`, { method: "POST", body: from ? { lastDay: dayBefore(from) } : {} }), from ? `Se queda hasta el ${shortDay(dayBefore(from))}` : "Quitado del horario", reload)}>×</button>
                  </div>
                )) : <span className="muted small">—</span>}
              </div>
            );
          })}
        </div>
      )}
      <p className="muted hint">Recepción ve estas clases cada día en Mostrador → Clases y solo anota cuántas personas llegaron.</p>
    </Modal>
  );
}

function TiersForm({ tiers, onClose, onSaved }: { tiers: Tier[]; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [rows, setRows] = useState(tiers.map((t) => ({ min: String(t.minPeople), rate: String(t.rateCents / 100) })));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/finance/tiers", { method: "PUT", body: { tiers: rows.filter((r) => r.min !== "").map((r) => ({ minPeople: Number(r.min), rateCents: pesos(r.rate) })) } }), "Tarifa guardada", onSaved);
  };
  return (
    <Modal title="Tarifa por asistencia" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <p className="muted hint">Aplica a las maestras que cobran “por clase, según asistencia”. Cada fila vale desde ese número de personas hasta la siguiente.</p>
        {rows.map((r, i) => (
          <div className="form-row" key={i}>
            <label><span className="tag">Desde (personas)</span><input type="number" min={0} value={r.min} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))} /></label>
            <label><span className="tag">Paga</span><input inputMode="decimal" value={r.rate} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} /></label>
          </div>
        ))}
        <button type="button" className="ghost small" onClick={() => setRows([...rows, { min: "", rate: "" }])}>+ Agregar rango</button>
        <button type="submit" className="primary">Guardar tarifa</button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Ingresos

interface Source { id: string; name: string; kind: "platform" | "other"; visitRateCents: number | null; classRateCents: number | null; classes: number | null; active: number }
interface IncomeRow { id: string; sourceId: string; source: string; kind: string; period: string; receivedOn: string | null; amountCents: number; visits: number | null; note: string | null; voidedAt: string | null }

function Income({ month }: { month: string }) {
  const voidRow = useVoid();
  const { data, error, reload } = useLoad<{ sources: Source[]; entries: IncomeRow[]; previous: { sourceId: string; amountCents: number }[] }>(`/admin/finance/income?month=${month}`);
  const s = useLoad<SummaryData>(`/admin/finance/summary?month=${month}`);
  const [modal, setModal] = useState<null | { kind: "entry"; source?: Source } | { kind: "source" }>(null);
  const bySource = useMemo(() => {
    const m = new Map<string, { cents: number; visits: number }>();
    data?.entries.filter((e) => !e.voidedAt).forEach((e) => {
      const cur = m.get(e.sourceId) ?? { cents: 0, visits: 0 };
      m.set(e.sourceId, { cents: cur.cents + e.amountCents, visits: cur.visits + (e.visits ?? 0) });
    });
    return m;
  }, [data]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;
  const prev = new Map(data.previous.map((p) => [p.sourceId, p.amountCents]));
  const sources = data.sources.filter((x) => x.active);
  const platformTotal = sources.filter((x) => x.kind === "platform").reduce((n, x) => n + (bySource.get(x.id)?.cents ?? 0), 0);

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "entry" })}>Registrar ingreso</button>
        <button className="ghost small" onClick={() => setModal({ kind: "source" })}>Agregar plataforma u origen</button>
      </div>
      <div className="kpis">
        <div className="kpi feature"><span className="tag">Plataformas</span><strong>{money(platformTotal)}</strong><span className="muted">{monthName(month)}</span></div>
        <div className="kpi"><span className="tag">Mostrador</span><strong>{s.data ? money(s.data.income.counter) : "…"}</strong><span className="muted">Se suma solo desde Nueva venta</span></div>
        <div className="kpi"><span className="tag">Otros ingresos</span><strong>{s.data ? money(s.data.income.other) : "…"}</strong><span className="muted">Clases privadas y demás</span></div>
      </div>

      <div className="source-grid">
        {sources.map((x) => {
          const cur = bySource.get(x.id);
          const before = prev.get(x.id);
          const delta = cur && before ? Math.round(((cur.cents - before) / before) * 100) : null;
          return (
            <button key={x.id} className={cur ? "panel source is-set" : "panel source"} onClick={() => setModal({ kind: "entry", source: x })}>
              <span className="tag">{x.name}{x.kind === "other" ? " · otro" : ""}</span>
              <strong>{cur ? money(cur.cents) : "Sin registrar"}</strong>
              <span className="muted">
                {x.classRateCents ? <span className="block">{x.classes ?? 0} clases × {money(x.classRateCents)} = <strong>{money((x.classes ?? 0) * x.classRateCents)}</strong> por cobrar</span> : null}
                {cur?.visits ? `${cur.visits} visitas · ` : ""}
                {before ? `mes anterior ${money(before)}` : "sin dato del mes anterior"}
                {delta !== null ? <span className={delta < 0 ? "neg" : "pos"}> {delta > 0 ? "▲" : delta < 0 ? "▼" : ""}{Math.abs(delta)}%</span> : null}
              </span>
            </button>
          );
        })}
      </div>

      <section className="panel">
        <h2>Movimientos de {monthName(month, { month: "long" })}</h2>
        {data.entries.length === 0 ? <p className="muted">Toca una plataforma para registrar lo que pagó este mes.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Origen</th><th>Recibido</th><th className="num">Visitas</th><th className="num">Monto</th><th /></tr></thead>
              <tbody>
                {data.entries.map((r) => (
                  <tr key={r.id} className={r.voidedAt ? "voided" : ""}>
                    <td>{r.source}{r.note ? <span className="muted block">{r.note}</span> : null}</td>
                    <td>{dayLabel(r.receivedOn)}</td><td className="num">{r.visits ?? "—"}</td><td className="num">{money(r.amountCents)}</td>
                    <td>{r.voidedAt ? <span className="muted">Anulado</span> : <button className="link" onClick={() => voidRow(`/admin/finance/income/${r.id}`, "Ingreso anulado", reload)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal?.kind === "entry" ? <IncomeForm month={month} sources={sources} initial={modal.source} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); s.reload(); }} /> : null}
      {modal?.kind === "source" ? <SourceForm onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
    </>
  );
}

function IncomeForm({ month, sources, initial, onClose, onSaved }: { month: string; sources: Source[]; initial?: Source; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const expected = (x?: Source) => (x?.classRateCents && x.classes ? String((x.classes * x.classRateCents) / 100) : "");
  const [f, setF] = useState({ sourceId: initial?.id ?? sources[0]?.id ?? "", amount: expected(initial), visits: "", receivedOn: "", note: "" });
  const source = sources.find((x) => x.id === f.sourceId);
  const setVisits = (v: string) => setF((cur) => ({ ...cur, visits: v, amount: source?.visitRateCents && v ? String((Number(v) * source.visitRateCents) / 100) : cur.amount }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/finance/income", { method: "POST", body: { sourceId: f.sourceId, period: month, amountCents: pesos(f.amount), visits: f.visits ? Number(f.visits) : null, receivedOn: f.receivedOn || null, note: f.note || null } }), "Ingreso registrado", onSaved);
  };
  return (
    <Modal title={`Ingreso de ${monthName(month)}`} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Origen</span>
          <select value={f.sourceId} onChange={(e) => setF({ ...f, sourceId: e.target.value })}>{sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>
        <div className="form-row">
          <label><span className="tag">Visitas <span className="muted">(opcional)</span></span><input type="number" min={0} value={f.visits} onChange={(e) => setVisits(e.target.value)} /></label>
          <label><span className="tag">Monto</span><input required inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        </div>
        {source?.visitRateCents ? <p className="muted hint">{source.name} paga {money(source.visitRateCents)} por visita: escribe las visitas y el monto se calcula solo.</p> : null}
        <label><span className="tag">Día que llegó el dinero <span className="muted">(opcional)</span></span><input type="date" value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></label>
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <p className="muted hint">Se cuenta en {monthName(month)} aunque la plataforma pague después.</p>
        <button type="submit" className="primary">Guardar ingreso</button>
      </form>
    </Modal>
  );
}

function SourceForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ name: "", kind: "platform", rate: "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/finance/sources", { method: "POST", body: { name: f.name, kind: f.kind, visitRateCents: centsOrNull(f.rate) } }), "Origen agregado", onSaved);
  };
  return (
    <Modal title="Agregar origen de ingreso" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Nombre</span><input required autoFocus value={f.name} placeholder="Ej. ClassPass" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="seg kind" role="radiogroup" aria-label="Tipo">
          <button type="button" role="radio" aria-checked={f.kind === "platform"} className={f.kind === "platform" ? "on" : ""} onClick={() => setF({ ...f, kind: "platform" })}>Plataforma</button>
          <button type="button" role="radio" aria-checked={f.kind === "other"} className={f.kind === "other" ? "on" : ""} onClick={() => setF({ ...f, kind: "other" })}>Otro ingreso</button>
        </div>
        <label><span className="tag">Pago por visita <span className="muted">(opcional)</span></span><input inputMode="decimal" placeholder="$" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
        <button type="submit" className="primary">Agregar</button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Gastos

interface Recurring { id: string; name: string; expectedCents: number | null; active: number; autoFrom: string | null; everyMonths: number; cycleFrom: string | null; due: number; dueDay: number | null; unconfirmedId: string | null; paidOn: string | null; paidCents: number; lastCents: number | null }
interface ExpenseRow { id: string; kind: "fixed" | "variable"; recurringId: string | null; category: string; concept: string; period: string; spentOn: string | null; amountCents: number; paidFrom: string; note: string | null; voidedAt: string | null }
const BASE_CATEGORIES = ["Insumos smoothies", "Tienda", "Limpieza", "Decoración", "Mantenimiento", "Publicidad", "Otros"];

function Expenses({ month }: { month: string }) {
  const voidRow = useVoid();
  const act = useAction();
  const { data, error, reload } = useLoad<{ recurring: Recurring[]; entries: ExpenseRow[]; categories: string[]; accounts: string[] }>(`/admin/finance/expenses?month=${month}`);
  const [modal, setModal] = useState<null | { kind: "fixed"; item: Recurring } | { kind: "variable" } | { kind: "recurring" } | { kind: "adjust"; item: Recurring }>(null);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;
  const live = data.entries.filter((e) => !e.voidedAt);
  const fixedTotal = live.filter((e) => e.kind === "fixed").reduce((n, e) => n + e.amountCents, 0);
  const variableTotal = live.filter((e) => e.kind === "variable").reduce((n, e) => n + e.amountCents, 0);
  const recurring = data.recurring.filter((r) => r.active);
  // Automatic only from its start month; before that it behaves like a manual one.
  const isAuto = (r: Recurring) => !!r.autoFrom && r.autoFrom <= month;
  const pending = recurring.filter((r) => (!r.paidCents && !isAuto(r) && r.due) || (r.unconfirmedId && r.dueDay));
  const markPaid = (id: string) => act(() => api(`/admin/finance/expenses/${id}/paid`, { method: "POST", body: {} }), "Marcado como pagado", reload);
  const categories = [...new Set([...BASE_CATEGORIES, ...data.categories])];
  const byCategory = [...live.filter((e) => e.kind === "variable").reduce((m, e) => m.set(e.category, (m.get(e.category) ?? 0) + e.amountCents), new Map<string, number>())]
    .map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "variable" })}>Registrar gasto</button>
        <button className="ghost small" onClick={() => setModal({ kind: "recurring" })}>Agregar gasto fijo</button>
      </div>
      <div className="kpis">
        <div className="kpi"><span className="tag">Gastos fijos</span><strong>{money(fixedTotal)}</strong><span className="muted">{pending.length ? `${pending.length} por pagar` : "Todos pagados"}</span></div>
        <div className="kpi"><span className="tag">Gastos variables</span><strong>{money(variableTotal)}</strong><span className="muted">{live.filter((e) => e.kind === "variable").length} compras</span></div>
        <div className="kpi feature"><span className="tag">Total del mes</span><strong>{money(fixedTotal + variableTotal)}</strong><span className="muted">Sin sueldos de maestras</span></div>
      </div>

      <section className="panel">
        <h2>Gastos fijos de {monthName(month, { month: "long" })}</h2>
        <ul className="checklist">
          {recurring.map((r) => {
            const hint = r.expectedCents ?? r.lastCents;
            return (
              <li key={r.id} className={r.paidCents ? "is-paid" : ""}>
                <span className="check" aria-hidden>{r.paidCents ? "✓" : ""}</span>
                <span className="grow">
                  <strong>{r.name}</strong>{isAuto(r) ? <span className="chip auto">Automático</span> : r.autoFrom ? <span className="chip auto">Automático desde {monthName(r.autoFrom, { month: "long" })}</span> : null}
                  <span className="muted block">
                    {isAuto(r)
                      ? r.unconfirmedId && r.dueDay ? `${money(r.paidCents)} · vence el día ${r.dueDay}`
                      : r.paidCents ? `${money(r.paidCents)} · ${r.paidOn ? `pagado el ${dayLabel(r.paidOn)}` : "se registra solo cada mes"}` : `${money(r.expectedCents ?? 0)} · anulado este mes`
                      : r.paidCents ? `Pagado ${money(r.paidCents)}${r.everyMonths > 1 ? ` · cubre ${r.everyMonths} meses` : ""}`
                      : !r.due ? `${EVERY[r.everyMonths] ?? `Cada ${r.everyMonths} meses`} · toca en ${monthName(nextDue(month, r), { month: "long" })}`
                      : hint ? `Normalmente ${money(hint)}` : "Sin monto de referencia"}
                  </span>
                </span>
                <button className="link small" onClick={() => setModal({ kind: "adjust", item: r })}>Ajustar</button>
                {r.unconfirmedId && r.dueDay ? <button className="small primary" onClick={() => markPaid(r.unconfirmedId!)}>Ya se pagó</button> : null}
                {!isAuto(r) ? <button className={r.paidCents || !r.due ? "small ghost" : "small primary"} onClick={() => setModal({ kind: "fixed", item: r })}>{r.paidCents ? "Agregar otro" : "Registrar pago"}</button> : null}
              </li>
            );
          })}
        </ul>
      </section>

      {byCategory.length ? (
        <section className="panel chart-panel">
          <h2>Variables por categoría</h2>
          <HBars rows={byCategory} valueLabel={money} />
        </section>
      ) : null}

      <section className="panel">
        <h2>Movimientos de {monthName(month, { month: "long" })}</h2>
        {data.entries.length === 0 ? <p className="muted">Sin gastos registrados.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Día</th><th>Concepto</th><th>Categoría</th><th className="num">Monto</th><th>Salió de</th><th /></tr></thead>
              <tbody>
                {data.entries.map((r) => (
                  <tr key={r.id} className={r.voidedAt ? "voided" : ""}>
                    <td>{dayLabel(r.spentOn)}</td><td>{r.concept}{r.note ? <span className="muted block">{r.note}</span> : null}</td>
                    <td>{r.kind === "fixed" ? "Fijo" : r.category}</td><td className="num">{money(r.amountCents)}</td><td>{r.paidFrom}</td>
                    <td>{r.voidedAt ? <span className="muted">Anulado</span> : <button className="link" onClick={() => voidRow(`/admin/finance/expenses/${r.id}`, "Gasto anulado", reload)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal?.kind === "fixed" || modal?.kind === "variable" ? (
        <ExpenseForm month={month} item={modal.kind === "fixed" ? modal.item : undefined} categories={categories} accounts={data.accounts} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />
      ) : null}
      {modal?.kind === "recurring" ? <RecurringForm onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
      {modal?.kind === "adjust" ? <RecurringAdjust item={modal.item} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
    </>
  );
}

function ExpenseForm({ month, item, categories, accounts, onClose, onSaved }: { month: string; item?: Recurring; categories: string[]; accounts: string[]; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const hint = item ? item.expectedCents ?? item.lastCents : null;
  const [f, setF] = useState({ category: categories[0], concept: "", amount: hint && !item?.paidCents ? String(hint / 100) : "", spentOn: defaultDay(month), paidFrom: accounts[0] ?? "SLOU", note: "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = item
      ? { recurringId: item.id, period: month, spentOn: f.spentOn, amountCents: pesos(f.amount), paidFrom: f.paidFrom, note: f.note || null }
      : { category: f.category, concept: f.concept, period: month, spentOn: f.spentOn, amountCents: pesos(f.amount), paidFrom: f.paidFrom, note: f.note || null };
    act(() => api("/admin/finance/expenses", { method: "POST", body }), "Gasto registrado", onSaved);
  };
  return (
    <Modal title={item ? `Pagar ${item.name}` : "Registrar gasto"} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        {!item ? (
          <div className="form-row">
            <label><span className="tag">Categoría</span>
              <input list="categories" required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
              <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label><span className="tag">Concepto</span><input required autoFocus placeholder="Ej. Fresa, vasos, calcetas" value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label>
          </div>
        ) : null}
        <div className="form-row">
          <label><span className="tag">Monto</span><input required inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Día</span><input type="date" value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></label>
        </div>
        <AccountField value={f.paidFrom} accounts={accounts} onChange={(v) => setF({ ...f, paidFrom: v })} />
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button type="submit" className="primary">Guardar gasto</button>
      </form>
    </Modal>
  );
}

function RecurringForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ name: "", amount: "", auto: false });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/finance/recurring", { method: "POST", body: { name: f.name, expectedCents: centsOrNull(f.amount), auto: f.auto } }), "Gasto fijo agregado", onSaved);
  };
  return (
    <Modal title="Agregar gasto fijo" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <p className="muted hint">Un gasto que se repite cada mes (agua, internet, software). Aparecerá en la lista para marcarlo como pagado.</p>
        <label><span className="tag">Nombre</span><input required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label><span className="tag">Monto habitual {f.auto ? null : <span className="muted">(opcional)</span>}</span><input inputMode="decimal" placeholder="$" required={f.auto} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })} /><span>Siempre es el mismo monto: registrarlo solo cada mes</span></label>
        <button type="submit" className="primary">Agregar</button>
      </form>
    </Modal>
  );
}

// Amount and "automatic" switch of a fixed cost. A new amount applies from the
// next month booked; to fix the current one, void it and register it by hand.
function RecurringAdjust({ item, onClose, onSaved }: { item: Recurring; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ amount: item.expectedCents != null ? String(item.expectedCents / 100) : "", auto: !!item.autoFrom, every: item.everyMonths, dueDay: item.dueDay ? String(item.dueDay) : "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api(`/admin/finance/recurring/${item.id}`, { method: "PATCH", body: { expectedCents: centsOrNull(f.amount), auto: f.auto, dueDay: f.dueDay ? Number(f.dueDay) : null, ...(f.every !== item.everyMonths ? { everyMonths: f.every } : {}) } }), "Gasto fijo actualizado", onSaved);
  };
  return (
    <Modal title={item.name} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <div className="form-row">
          <label><span className="tag">Monto</span><input inputMode="decimal" placeholder="$" required={f.auto} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Se paga a más tardar el día <span className="muted">(opcional)</span></span><input type="number" inputMode="numeric" min={1} max={31} placeholder="Ej. 10" value={f.dueDay} onChange={(e) => setF({ ...f, dueDay: e.target.value })} /></label>
        </div>
        <div className="seg" role="radiogroup" aria-label="Cada cuánto llega">
          {[1, 2].map((n) => <button key={n} type="button" role="radio" aria-checked={f.every === n} className={f.every === n ? "on" : ""} onClick={() => setF({ ...f, every: n })}>{EVERY[n]}</button>)}
        </div>
        <label className="check"><input type="checkbox" checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })} /><span>Siempre es el mismo monto: registrarlo solo</span></label>
        {f.every > 1 && f.every !== item.everyMonths ? <p className="muted hint">El ciclo cuenta desde el último mes en que se pagó.</p> : null}
        <p className="muted hint">{f.auto ? "Se registra solo al empezar cada mes. Si un mes no se pagó, anúlalo en Movimientos. Un monto nuevo aplica del siguiente mes en adelante." : "Cada mes aparece como pendiente hasta que registres el pago con el monto real (por ejemplo, la luz)."}</p>
        <button type="submit" className="primary">Guardar</button>
      </form>
    </Modal>
  );
}

const EVERY: Record<number, string> = { 1: "Mensual", 2: "Bimestral" };
// First month after `month` in which an every-N-months cost is due again.
function nextDue(month: string, r: Recurring) {
  const idx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const base = idx(r.cycleFrom ?? month);
  let i = idx(month) + 1;
  while (((i - base) % r.everyMonths + r.everyMonths) % r.everyMonths !== 0) i++;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}
