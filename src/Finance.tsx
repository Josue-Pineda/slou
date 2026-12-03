import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Download, Printer } from "lucide-react";
import { api, errorText, mxn, pesos, studioBeds, type User } from "./api";
import { BarChart, HBars, Legend, type Series } from "./Charts";
import { downloadCsv } from "./csv";
import { ConfirmModal, consumeNewParam, Empty, Loading, Modal, SearchField, staffNav, useRefreshOnReturn, useToast, VoidButton, WorkBar } from "./ui";
import { Invoices, Platforms } from "./Invoices";
import { FituneFees, type MonthFees } from "./CardFees";
import { CashFlow } from "./CashFlow";
import { clock, plural } from "./time";

// Studio bookkeeping, replacing the "Pagos maestras" spreadsheet. Four views
// share one month: Resumen (income statement), Maestras, Ingresos, Gastos.

export type Section = "resumen" | "maestras" | "ingresos" | "gastos" | "plataformas" | "facturas";
export const SECTIONS: Section[] = ["maestras", "ingresos", "gastos", "plataformas", "facturas"];
const TITLE: Record<Section, string> = { resumen: "Resumen del mes", maestras: "Nómina del mes", ingresos: "Ingresos", gastos: "Gastos", plataformas: "Cuadre de plataformas", facturas: "Facturas" };

const todayLocal = () => new Date().toLocaleDateString("en-CA");
const shift = (m: string, by: number) => {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const monthName = (m: string, opts: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" }) =>
  new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString("es-MX", opts);
const Cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shortMonth = (m: string) => monthName(m, { month: "short" }).replace(".", "");
// The day a new record defaults to: today inside the current month, the last day of a past one.
export const defaultDay = (m: string) => {
  const t = todayLocal();
  if (t.startsWith(m)) return t;
  const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0);
  return last.toLocaleDateString("en-CA");
};
export const dayLabel = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" }) : "—");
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
    history.replaceState(history.state, "", url);
    setMonth(m);
  };
  return [month, set];
}

export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const id = ++seq.current;
    setError(null);
    setLoading(true);
    api<T>(path)
      .then((next) => { if (seq.current === id) setData(next); })
      .catch((e) => { if (seq.current === id) setError(errorText(e)); })
      .finally(() => { if (seq.current === id) setLoading(false); });
  }, [path]);
  useEffect(load, [load]);
  useRefreshOnReturn(load);
  return { data, error, loading, reload: load };
}

// Voids a row right away and offers "Deshacer" instead of asking first:
// faster on the iPad, and a slip of the finger costs one tap to fix.
export function useVoid() {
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
export function useAction() {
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

// Resumen shows the month as earned (service month) or as cash (by the day money moved).
function useView(): ["mes" | "flujo", (v: "mes" | "flujo") => void] {
  const [view, setView] = useState<"mes" | "flujo">(() => (new URLSearchParams(location.search).get("vista") === "flujo" ? "flujo" : "mes"));
  const set = (v: "mes" | "flujo") => {
    const url = new URL(location.href);
    if (v === "flujo") url.searchParams.set("vista", v); else url.searchParams.delete("vista");
    history.replaceState(history.state, "", url);
    setView(v);
  };
  return [view, set];
}

export default function Finance({ user, onLogout, section }: { user: User; onLogout: () => void; section: Section }) {
  const [month, setMonth] = useMonth();
  const [view, setView] = useView();
  const isCurrent = month === todayLocal().slice(0, 7);
  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <h1>{TITLE[section]}</h1>
        <div className="month-pick" aria-label="Mes">
          {!isCurrent ? <button type="button" className="ghost small jump-today-btn" onClick={() => setMonth(todayLocal().slice(0, 7))}>Este mes</button> : null}
          <button className="small ghost" onClick={() => setMonth(shift(month, -1))} aria-label="Mes anterior">‹</button>
          <strong>{Cap(monthName(month))}</strong>
          <button className="small ghost" onClick={() => setMonth(shift(month, 1))} aria-label="Mes siguiente" disabled={isCurrent}>›</button>
        </div>
      </div>
      {section === "resumen" ? (
        <div className="seg kind" role="radiogroup" aria-label="Vista del resumen">
          <button type="button" role="radio" aria-checked={view === "mes"} className={view === "mes" ? "on" : ""} onClick={() => setView("mes")}>Mes de servicio</button>
          <button type="button" role="radio" aria-checked={view === "flujo"} className={view === "flujo" ? "on" : ""} onClick={() => setView("flujo")}>Flujo de caja</button>
        </div>
      ) : null}
      {section === "resumen" ? (view === "flujo" ? <CashFlow month={month} /> : <Summary month={month} />) : null}
      {section === "maestras" ? <Teachers key={month} month={month} onMonthChange={setMonth} /> : null}
      {section === "ingresos" ? <Income month={month} /> : null}
      {section === "gastos" ? <Expenses month={month} /> : null}
      {section === "plataformas" ? <Platforms month={month} /> : null}
      {section === "facturas" ? <Invoices month={month} /> : null}
    </main>
  );
}

// ---------------------------------------------------------------- Resumen

interface SummaryData {
  income: { platforms: number; counter: number; other: number; invoices: number; estimated: number; platformFees: number; counterFees: number; estimated_detail: { name: string; cents: number; basis: PlatformBasis; visits: number; classes: number }[]; total: number; platforms_detail: { name: string; cents: number; visits: number | null }[]; other_detail: { name: string; cents: number }[]; counter_detail: { category: string; cents: number; units: number }[] };
  expenses: { teachers: number; fixed: number; variable: number; total: number; teachers_detail: { name: string; cents: number }[]; fixed_detail: { concept: string; cents: number }[]; variable_detail: { category: string; cents: number }[] };
  result: number;
  sheet: Sheet;
  margin: number | null;
  earnedByTeacher: { name: string; classes: number; people: number; cents: number }[];
  teachersOwedCents: number;
  partnerSavings: { name: string; classes: number; cents: number }[];
  groups: { grp: string; classes: number; people: number; cents: number }[];
  clients: { id: string; name: string; rateCents: number; classes: number; people: number; teacherCents: number; receivedCents: number; expectedCents: number; marginCents: number }[];
  paidFrom: { account: string; cents: number }[];
  trend: { month: string; platforms: number; invoices: number; estimated: number; counter: number; other: number; teachers: number; fixed: number; variable: number; income: number; expenses: number; result: number }[];
  payments: MonthPayments;
}

const COUNTER_LABEL: Record<string, string> = { smoothie: "Smoothies", merch: "Tienda", other: "Otros" };
const IN_SERIES: Series[] = [
  { key: "platforms", label: "Plataformas", color: "var(--ink)" },
  { key: "counter", label: "Front Desk", color: "var(--cup)" },
  { key: "other", label: "Otros", color: "var(--ink-soft)" },
];
const OUT_SERIES: Series[] = [
  { key: "teachers", label: "Maestras", color: "var(--cup-dark)" },
  { key: "fixed", label: "Fijos", color: "var(--ink)" },
  { key: "variable", label: "Variables", color: "#cdb8a5" },
];

function Summary({ month }: { month: string }) {
  const { data: d, error, reload } = useLoad<SummaryData>(`/admin/finance/summary?month=${month}`);
  const [detail, setDetail] = useState<LineDetail | null>(null);
  const opener = (kind: LineDetail["kind"], key: string, title: string) => () => setDetail({ kind, key, title });
  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  const empty = d.income.total === 0 && d.expenses.total === 0;
  const s = d.sheet;
  const trend = d.trend.filter((t, i) => i >= d.trend.findIndex((x) => x.income || x.expenses) || i >= 6);
  const prevTrend = d.trend.find((t) => t.month === shift(month, -1));
  const vsPrev = (cur: number, prev: number | undefined, invert = false) => {
    if (prev === undefined || (prev === 0 && cur === 0)) return null;
    if (prev === 0) return { text: "sin dato mes ant.", cls: "muted" };
    const delta = Math.round(((cur - prev) / Math.abs(prev)) * 100);
    if (delta === 0) return { text: "igual que mes ant.", cls: "muted" };
    const good = invert ? delta < 0 : delta > 0;
    const diff = cur - prev;
    const label = Math.abs(delta) > 500
      ? `${diff > 0 ? "+" : "−"}${money(Math.abs(diff))} vs mes ant.`
      : `${delta > 0 ? "+" : "−"}${Math.abs(delta)}% vs mes ant.`;
    return { text: label, cls: good ? "kpi-delta up" : "kpi-delta down" };
  };
  const balanceDelta = vsPrev(d.result, prevTrend?.result);
  const incomeDelta = vsPrev(d.income.total, prevTrend?.income);
  const expenseDelta = vsPrev(d.expenses.total, prevTrend?.expenses, true);
  const exportSheet = () => {
    const rows: (string | number)[][] = [];
    const add = (sec: string, concept: string, detail: string, gross: number, net: number) =>
      rows.push([sec, concept, detail, (gross / 100).toFixed(2), (net / 100).toFixed(2)]);
    for (const p of s.platforms) add("Ingresos plataformas", p.estimated ? `${p.name} (estimado)` : p.name, sheetNote(p) ?? "", p.grossCents, p.netCents);
    add("Ingresos plataformas", "Total plataformas", "", s.platformsGross, s.platformsNet);
    for (const r of s.sales) add("Ventas generales", r.kind === "counter" ? COUNTER_LABEL[r.label] ?? r.label : r.label, r.units ? `${r.units} pzas` : "", r.cents, r.netCents);
    if (s.otherIncomeCents) add("Ventas generales", "Otros ingresos registrados", "", s.otherIncomeCents, s.otherIncomeCents);
    add("Resumen", "Ingresos totales", "", s.incomeGross, s.incomeNet);
    for (const [i, w] of s.payroll.entries()) {
      for (const t of w.teachers) add(`Sueldos · Semana ${i + 1}`, t.name, t.paidFrom ?? "", t.cents, t.cents);
    }
    add("Sueldos", "Total sueldos", "", s.payrollCents, s.payrollCents);
    for (const r of s.fixed) add("Gastos fijos", r.concept, "", r.cents, r.cents);
    add("Gastos fijos", "Total gastos fijos", "", s.fixedCents, s.fixedCents);
    for (const r of s.general) add("Gastos generales", r.concept, [r.category, r.spentOn ?? ""].filter(Boolean).join(" · "), r.cents, r.cents);
    add("Gastos generales", "Total gastos generales", "", s.generalCents, s.generalCents);
    add("Resumen", "Total gastos", "", s.expensesCents, s.expensesCents);
    add("Resumen", "Balance total", "", s.balanceGross, s.balanceNet);
    downloadCsv(`slou-hoja-${month}.csv`, ["Sección", "Concepto", "Detalle", "Bruto (MXN)", "Neto (MXN)"], rows);
  };
  const pesosOf = (rows: typeof trend, keys: string[]) => rows.map((t) => ({ label: shortMonth(t.month), values: Object.fromEntries(keys.map((k) => [k, Math.round((t as unknown as Record<string, number>)[k] / 100)])) }));

  return (
    <>
      <div className="kpis">
        <div className={d.result >= 0 ? "kpi feature" : "kpi feature negative"}>
          <span className="tag">Balance del mes</span>
          <strong>{money(d.result)}</strong>
          <span className="muted">
            {d.margin === null ? "Sin ingresos registrados" : `${d.margin}% de los ingresos`}
            {balanceDelta ? ` · ${balanceDelta.text}` : ""}
          </span>
        </div>
        <div className="kpi">
          <span className="tag">Ingresos</span>
          <strong>{money(d.income.total)}</strong>
          <span className="muted">{pctOf(d.income.platforms + d.income.invoices + d.income.estimated, d.income.total)} de plataformas{d.income.estimated ? ` · ${money(d.income.estimated)} estimado` : ""}</span>
          {incomeDelta ? <span className={incomeDelta.cls}>{incomeDelta.text}</span> : null}
        </div>
        <div className="kpi">
          <span className="tag">Gastos</span>
          <strong>{money(d.expenses.total)}</strong>
          <span className="muted">{pctOf(d.expenses.teachers, d.expenses.total)} en maestras</span>
          {expenseDelta ? <span className={expenseDelta.cls}>{expenseDelta.text}</span> : null}
        </div>
        <div className="kpi"><span className="tag">Por pagar a maestras</span><strong>{money(Math.max(0, d.teachersOwedCents))}</strong><span className="muted">Clases dadas que aún no se pagan</span></div>
      </div>

      {d.payments.state !== "future" && d.payments.items.length ? <MonthPaymentsCard month={month} p={d.payments} /> : null}

      {empty ? (
        <Empty title={`Aún no hay movimientos en ${monthName(month, { month: "long" })}`}>
          Empieza por <a href={`/admin/finanzas/ingresos?mes=${month}`}>Ingresos</a> (lo que pagaron las plataformas), luego <a href={`/admin/finanzas/maestras?mes=${month}`}>Nómina del mes</a> y <a href={`/admin/finanzas/gastos?mes=${month}`}>Gastos</a>.
        </Empty>
      ) : (
        <section className="panel statement">
          <div className="panel-head-row">
            <h2>Hoja del mes · {monthName(month)}</h2>
            <div className="head-actions no-print">
              <button type="button" className="ghost small icon-label-btn" onClick={exportSheet}><Download aria-hidden />Exportar CSV</button>
              <button type="button" className="ghost small icon-label-btn" onClick={() => window.print()}><Printer aria-hidden />Imprimir / PDF</button>
            </div>
          </div>
          <p className="muted">En el orden de la hoja de recepción. <b>Bruto</b>: lo que paga cada plataforma antes de retenciones, con IVA. <b>Neto</b>: lo que llega al banco.</p>
          <div className="statement-scroll sheet-scroll" role="region" aria-label="Hoja del mes" tabIndex={0}><table className="data statement-table sheet-table" role="table">
            <thead role="rowgroup"><tr role="row">
              <th role="columnheader" scope="col">Concepto</th>
              <th id="sheet-gross" className="num" role="columnheader" scope="col">Bruto</th>
              <th id="sheet-net" className="num" role="columnheader" scope="col">Neto</th>
            </tr></thead>
            <tbody role="rowgroup">
              <SheetGroup label="Ingresos plataformas" />
              {s.platforms.map((p) => <SheetRow key={p.name} label={p.estimated ? `${p.name} · estimado` : p.name} note={[sheetNote(p), p.feeCents ? `${money(p.feeCents)} de comisiones de tarjeta` : null].filter(Boolean).join(" · ")} gross={p.grossCents} net={p.netCents} kind={p.name === "Fitune" ? "fitune" : undefined} open={opener("platform", p.name, p.name)} />)}
              <SheetRow label="Total plataformas" gross={s.platformsGross} net={s.platformsNet} variant="group-total" />
            </tbody>
            <tbody role="rowgroup">
              <SheetGroup label="Ventas generales" />
              {s.sales.length ? s.sales.map((r) => <SheetRow key={`${r.kind}-${r.label}`} label={r.kind === "counter" ? COUNTER_LABEL[r.label] ?? r.label : r.label} note={[r.units ? `${r.units} pzas` : null, r.feeCents ? `${money(r.feeCents)} de comisión de tarjeta` : null].filter(Boolean).join(" · ") || undefined} gross={r.cents} net={r.netCents}
                open={opener(r.kind === "counter" ? "sale" : "other", r.label, r.kind === "counter" ? COUNTER_LABEL[r.label] ?? r.label : r.label)} />) : <SheetRow label="Sin ventas" gross={0} net={0} />}
              {s.otherIncomeCents ? <SheetRow label="Otros ingresos registrados" gross={s.otherIncomeCents} net={s.otherIncomeCents} /> : null}
              <SheetRow label="Total ventas generales" gross={s.salesCents + s.otherIncomeCents} net={s.salesNetCents + s.otherIncomeCents} variant="group-total" />
              <SheetRow label="Ingresos totales" gross={s.incomeGross} net={s.incomeNet} variant="subtotal" />
            </tbody>
            <tbody role="rowgroup">
              <SheetGroup label="Sueldos" />
              {s.payroll.length ? s.payroll.map((w, i) => (
                <Fragment key={w.weekStart}>
                  <SheetRow label={`Semana ${i + 1}`} note={weekRange(w.weekStart, w.weekEnd)} gross={w.cents} net={w.cents} variant="week" />
                  {w.teachers.map((t) => <SheetRow key={t.name} label={t.name} note={t.paidFrom} gross={t.cents} net={t.cents} open={opener("payroll", `${t.name}|${w.weekStart}`, `${t.name} · semana ${i + 1}`)} />)}
                </Fragment>
              )) : <SheetRow label="Sin pagos en el mes" gross={0} net={0} />}
              <SheetRow label="Total sueldos" gross={s.payrollCents} net={s.payrollCents} variant="group-total" />
            </tbody>
            <tbody role="rowgroup">
              <SheetGroup label="Gastos fijos" />
              {s.fixed.map((r) => <SheetRow key={r.concept} label={r.concept} gross={r.cents} net={r.cents} open={opener("fixed", r.concept, r.concept)} />)}
              <SheetRow label="Total gastos fijos" gross={s.fixedCents} net={s.fixedCents} variant="group-total" />
            </tbody>
            <tbody role="rowgroup">
              <SheetGroup label="Gastos generales" />
              {s.general.map((r) => <SheetRow key={r.id} label={r.concept} note={[r.category, r.spentOn ? dayShort(r.spentOn) : null].filter(Boolean).join(" · ")} gross={r.cents} net={r.cents} kind="general" open={opener("general", r.id, r.concept)} />)}
              <SheetRow label="Total gastos generales" gross={s.generalCents} net={s.generalCents} variant="group-total" />
              <SheetRow label="Total gastos" gross={s.expensesCents} net={s.expensesCents} variant="subtotal" />
              <SheetRow label="Balance total" gross={s.balanceGross} net={s.balanceNet} variant="bottom-line" />
            </tbody>
          </table></div>
          {d.partnerSavings.length ? (
            <div className="savings">
              <span className="tag">Ahorro por clases de socias</span>
              {d.partnerSavings.map((r) => (
                <p key={r.name}><strong>{money(r.cents)}</strong> · {r.name} dio {r.classes} {r.classes === 1 ? "clase" : "clases"} sin cobrar. Si cobrara como las demás, el resultado sería <strong>{money(d.result - r.cents)}</strong>.</p>
              ))}
            </div>
          ) : null}
          <p className="muted hint">Sueldos = lo que se pagó en el mes. Las ventas del Front Desk se suman solas desde Nueva venta. En los cobros con tarjeta (Fitune y Nueva venta), el neto ya descuenta la comisión de la terminal o de Stripe; ábrelos para ver el desglose.</p>
        </section>
      )}
      {detail ? <LineDetailModal key={`${detail.kind}:${detail.key}`} month={month} detail={detail} onClose={() => setDetail(null)} onChanged={(next) => {
        if (next) setDetail((current) => current === detail ? next : current);
        reload();
      }} /> : null}
      {!empty && s.bookings.length ? <BookingOrigins rows={s.bookings} /> : null}

      <TeacherDetail month={month} income={d.income.total} />

      {d.clients.map((k) => (
        <section key={k.id} className="panel">
          <h2>Convenio {k.name} · {monthName(month, { month: "long" })}</h2>
          <div className="kpis">
            <div className="kpi"><span className="tag">Clases dadas</span><strong>{k.classes}</strong><span className="muted">{k.people} asistencias · tarifas según fecha</span></div>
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
          <p className="muted hint">Los grupos de convenio conservan sus clases exclusivas.</p>
        </section>
      ) : null}

      <div className="chart-grid two">
        <section className="panel chart-panel">
          <div className="chart-head"><h2>Ingresos por mes</h2><Legend series={IN_SERIES} /></div>
          <BarChart ariaLabel="Ingresos por mes" data={pesosOf(trend.map((t) => ({ ...t, platforms: t.platforms + (t.invoices ?? 0) + (t.estimated ?? 0) })), ["platforms", "counter", "other"])} series={IN_SERIES} format={pesosAxis} height={190} />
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

// ---------------------------------------------------------------- Pagos del mes

// When each platform pays the month (monthPayments in worker/finance.ts): the
// platforms count a calendar month and pay it in the next one, each on its day.
// The month is closed when its last payment arrives.
type PaymentStatus = "received" | "pending" | "late";
type MonthPayments = {
  state: "future" | "running" | "waiting" | "closed"; pending: number; late: number; closedOn: string | null; nextExpectedOn: string | null;
  items: { sourceId: string; name: string; expectedOn: string; receivedOn: string | null; cents: number; estimated: boolean; status: PaymentStatus }[];
};
const PAY_LABEL: Record<PaymentStatus, string> = { received: "Llegó", pending: "Por llegar", late: "Atrasado" };
function MonthPaymentsCard({ month, p }: { month: string; p: MonthPayments }) {
  const name = monthName(month, { month: "long" });
  const status = {
    future: "",
    running: `${Cap(name)} sigue en curso. Las plataformas lo pagan el mes siguiente, a partir del ${dayLabel(p.items.map((i) => i.expectedOn).sort()[0] ?? null)}.`,
    waiting: `${p.pending === 1 ? "Falta 1 pago" : `Faltan ${p.pending} pagos`}${p.late ? `, ${p.late === 1 ? "1 atrasado" : `${p.late} atrasados`}` : ""}. ${Cap(name)} se cierra cuando llegue el último.`,
    closed: p.closedOn ? `Cerrado el ${dayLabel(p.closedOn)}: llegaron todos los pagos de ${name}.` : `Cerrado: llegaron todos los pagos de ${name}.`,
  }[p.state];
  return (
    <section className="panel">
      <h2>Pagos de {name}</h2>
      <p className={p.late ? "error" : "muted"}>{status}</p>
      <ul className="checklist">
        {p.items.map((i) => (
          <li key={i.sourceId} className={i.status === "received" ? "is-paid" : ""}>
            <span className="check" aria-hidden>{i.status === "received" ? <Check size={14} /> : null}</span>
            <span className="grow">
              <strong>{i.name}</strong>
              <span className={i.status === "late" ? "error block" : "muted block"}>
                {i.status === "received" ? (i.receivedOn ? `Llegó el ${dayLabel(i.receivedOn)}` : "Llegó (sin fecha registrada)") : `${PAY_LABEL[i.status]} · se espera a más tardar el ${dayLabel(i.expectedOn)}`}
              </span>
            </span>
            <strong className="num">{i.estimated ? "≈ " : ""}{money(i.cents)}</strong>
            {i.status === "received" ? null : <a className="link small" href={`/admin/finanzas/ingresos?mes=${month}`}>Registrar</a>}
          </li>
        ))}
      </ul>
      <p className="muted hint">Cada pago se registra en el mes que paga ({name}), con el día que llegó. Ese día es el que cuenta en el flujo de caja.</p>
    </section>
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
// The month as the reception spreadsheet reads it (see /admin/finance/summary → sheet).
interface SheetPlatform { name: string; basis: PlatformBasis; visits: number; classes: number; visitRateCents: number | null; estimated: boolean; feeCents: number; grossCents: number; netCents: number }
interface Sheet {
  fees: MonthFees;
  platforms: SheetPlatform[]; platformsGross: number; platformsNet: number;
  sales: { label: string; kind: "counter" | "other"; units: number | null; cents: number; feeCents: number; netCents: number }[]; salesCents: number; salesNetCents: number; otherIncomeCents: number;
  incomeGross: number; incomeNet: number;
  payroll: { weekStart: string; weekEnd: string; cents: number; teachers: { name: string; cents: number; paidFrom: string }[] }[]; payrollCents: number;
  fixed: { concept: string; cents: number }[]; fixedCents: number;
  general: { id: string; concept: string; category: string; spentOn: string | null; cents: number }[]; generalCents: number;
  expensesCents: number; balanceGross: number; balanceNet: number;
  bookings: { kind: "platform" | "direct" | "courtesy"; label: string; booked: number; attended: number; noShows: number }[];
}
const dayShort = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
const weekRange = (a: string, b: string) => `${Number(a.slice(8))}${a.slice(5, 7) === b.slice(5, 7) ? "" : ` ${dayShort(a).split(" ")[1]}`}–${dayShort(b)}`;
// How each platform line was worked out, in the words of the spreadsheet.
const sheetNote = (p: SheetPlatform) => ({
  collected: p.visits ? `cobrado · ${plural(p.visits, "visita", "visitas")}` : "cobrado",
  invoiced: "factura por cobrar",
  classes: `${plural(p.classes, "clase", "clases")} × tarifa`,
  visits: `${plural(p.visits, "check-in", "check-ins")} × ${p.visitRateCents ? money(p.visitRateCents) : "tarifa"}`,
  none: p.visits ? `${plural(p.visits, "check-in", "check-ins")} · sin cobro ni factura todavía` : "sin movimientos",
})[p.basis];
// Bookings of the month by origin: platform or direct (the SLOU package used, from Fitune).
const ORIGIN_GROUP: Record<Sheet["bookings"][number]["kind"], string> = { platform: "Plataformas", direct: "Directas de SLOU", courtesy: "Cortesías" };
function BookingOrigins({ rows }: { rows: Sheet["bookings"] }) {
  const groups = (["platform", "direct", "courtesy"] as const).map((k) => ({ k, rows: rows.filter((r) => r.kind === k) })).filter((g) => g.rows.length);
  const tot = (rs: Sheet["bookings"]) => rs.reduce((t, r) => ({ booked: t.booked + r.booked, attended: t.attended + r.attended, noShows: t.noShows + r.noShows }), { booked: 0, attended: 0, noShows: 0 });
  const all = tot(rows);
  return (
    <section className="panel statement">
      <h2>Reservas del mes por origen</h2>
      <p className="muted">Lo que trae la extensión de Fitune y las reservas de la app: de plataforma o directas, según el paquete con que se pagó. Solo conteos; el dinero sale de la hoja.</p>
      <div className="statement-scroll" role="region" aria-label="Reservas por origen" tabIndex={0}><table className="data statement-table">
        <thead><tr><th>Origen</th><th className="num">Asistieron</th><th className="num">No asistieron</th><th className="num">Reservadas</th></tr></thead>
        <tbody>
          {groups.map((g) => {
            const t = tot(g.rows);
            return (
              <Fragment key={g.k}>
                <tr className="strong"><td>{ORIGIN_GROUP[g.k]}</td><td className="num">{t.attended}</td><td className="num">{t.noShows}</td><td className="num">{t.booked}</td></tr>
                {g.rows.map((r) => <tr key={`${g.k}-${r.label}`} className="indent"><td>{r.label}</td><td className="num">{r.attended}</td><td className="num">{r.noShows}</td><td className="num">{r.booked}</td></tr>)}
              </Fragment>
            );
          })}
          <tr className="subtotal"><td>Total</td><td className="num">{all.attended}</td><td className="num">{all.noShows}</td><td className="num">{all.booked}</td></tr>
        </tbody>
      </table></div>
    </section>
  );
}

function SheetGroup({ label }: { label: string }) {
  return <tr className="group" role="row"><th role="rowheader" scope="rowgroup" colSpan={3}>{label}</th></tr>;
}

type SheetRowVariant = "detail" | "week" | "group-total" | "subtotal" | "bottom-line";

function SheetRow({ label, note, gross, net, variant = "detail", open, kind }: { label: string; note?: string; gross: number | null; net: number; variant?: SheetRowVariant; open?: () => void; kind?: string }) {
  // Keep both header associations when CSS stacks the table cells on a phone.
  const conceptId = useId();
  const rowClass = `sheet-${variant}${open ? " openable" : ""}${variant === "bottom-line" && net < 0 ? " negative" : ""}`;
  return (
    <tr className={rowClass} role="row" onClick={open}>
      <th className="sheet-concept" id={conceptId} role="rowheader" scope="row">{open ? (
        <button type="button" className="line-open" data-kind={kind} onClick={(e) => { e.stopPropagation(); open(); }}><span className="line-open-label">{label}<ChevronRight aria-hidden /></span>{note ? <span className="line-open-note">{note}</span> : null}</button>
      ) : <>{label}{note ? <span className="muted"> · {note}</span> : null}</>}</th>
      <td className="num" role="cell" headers={`${conceptId} sheet-gross`}><span className="sheet-amount-label" aria-hidden="true">Bruto</span>{gross === null ? "—" : money(gross)}</td>
      <td className="num" role="cell" headers={`${conceptId} sheet-net`}><span className="sheet-amount-label" aria-hidden="true">Neto</span>{money(net)}</td>
    </tr>
  );
}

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
export interface Teacher { id: string; name: string; birthday?: string | null; scheme: Scheme; rateCents: number | null; active: number; balanceFrom: string; tiers?: Tier[] | null; tiersFrom?: string | null; savedCents: number | null; savedAllCents: number | null; classes: number; people: number; earnedCents: number; paidCents: number; owedCents: number }
interface Tier { minPeople: number; rateCents: number }
interface ClassRow { id: string; teacherId: string; teacher: string; date: string; time: string | null; people: number | null; cancelled?: number; payCents: number; note: string | null; voidedAt: string | null }
interface PaymentRow { id: string; teacherId: string; teacher: string; date: string; amountCents: number; method: string; paidFrom: string; weekStart: string | null; note: string | null; voidedAt: string | null }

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
const tierText = (tiers: Tier[]) =>
  tiers.map((t, i) => {
    const next = tiers[i + 1];
    const range = t.minPeople === 0 && next?.minPeople === 1 ? "0 personas" : next ? `${t.minPeople}–${next.minPeople - 1}` : `${t.minPeople} o más`;
    return `${range}: ${money(t.rateCents)}`;
  }).join(" · ");

function Teachers({ month, onMonthChange }: { month: string; onMonthChange: (month: string) => void }) {
  const voidRow = useVoid();
  const t = useLoad<{ teachers: Teacher[]; tiers: Tier[]; accounts: string[]; today: string }>(`/admin/finance/teachers?month=${month}`);
  const k = useLoad<{ classes: ClassRow[] }>(`/admin/finance/classes?month=${month}`);
  const p = useLoad<{ payments: PaymentRow[] }>(`/admin/finance/payments?month=${month}`);
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [payment, setPayment] = useState<PaymentRow | null>(null);
  useEffect(() => {
    if (!p.data) return;
    const url = new URL(location.href);
    const id = url.searchParams.get("pago");
    if (!id) return;
    url.searchParams.delete("pago");
    history.replaceState(history.state, "", url);
    const row = p.data.payments.find((x) => x.id === id && !x.voidedAt);
    if (row) setPayment(row);
  }, [p.data]);
  const reload = () => { t.reload(); k.reload(); p.reload(); };

  if (t.error) return <p className="error">{t.error}</p>;
  if (!t.data) return <Loading />;
  const teachers = t.data.teachers;
  const active = teachers.filter((x) => x.active);
  const payments = p.data?.payments.filter((x) => !x.voidedAt);
  const paid = payments?.reduce((sum, x) => sum + x.amountCents, 0);
  const owed = active.reduce((sum, x) => sum + Math.max(0, x.owedCents), 0);
  const monthLabel = monthName(month, { month: "long" });

  return (
    <>
      <div className="kpis">
        <div className="kpi feature"><span className="tag">Pagado a maestras en {monthLabel}</span><strong>{paid === undefined ? "—" : money(paid)}</strong>{payments ? <span className="muted">{plural(payments.length, "pago registrado", "pagos registrados")}</span> : null}</div>
        <div className="kpi"><span className="tag">Por pagar</span><strong>{money(owed)}</strong><span className="muted">Clases dadas que aún no se pagan</span></div>
      </div>

      <section className="panel" aria-labelledby="teacher-payments-heading">
        <div className="panel-head-row">
          <h2 id="teacher-payments-heading">Pagos de {monthLabel}</h2>
          {payments?.length ? (
            <button
              type="button"
              className="ghost small icon-label-btn no-print"
              onClick={() => downloadCsv(
                `slou-nomina-${month}.csv`,
                ["Fecha", "Maestra", "Forma de pago", "Cuenta", "Monto (MXN)", "Nota"],
                payments.map((x) => [x.date, x.teacher, METHOD[x.method] ?? x.method, x.paidFrom, (x.amountCents / 100).toFixed(2), x.note ?? ""]),
              )}
            >
              <Download aria-hidden />Exportar CSV
            </button>
          ) : null}
        </div>
        {p.error ? <p className="error">{p.error}</p> : !p.data ? <Loading /> : <TeacherPayments rows={p.data.payments} onEdit={setPayment}
          onVoid={(row) => voidRow(`/admin/finance/payments/${row.id}`, "Pago anulado", reload)} />}
      </section>

      {!teachers.length ? (
        <Empty title="Aún no hay maestras">Agrégalas en Nómina → Semana, con su forma de pago. Ahí también se registran sus clases y sus pagos.</Empty>
      ) : (
        <div className="teacher-grid">
          {teachers.map((x) => (
            <article key={x.id} className={x.active ? "panel teacher" : "panel teacher off"}>
              <header>
                <h2>{x.name}</h2>
                <button className="link" onClick={() => setTeacher(x)}>Editar</button>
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
                    <td>{r.voidedAt ? <span className="muted">Anulada</span> : <VoidButton onConfirm={() => voidRow(`/admin/finance/classes/${r.id}`, "Clase anulada", reload)} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {teacher ? <TeacherForm teacher={teacher} tiers={t.data.tiers} today={t.data.today} onClose={() => setTeacher(null)} onSaved={() => { setTeacher(null); reload(); }} /> : null}
      {payment ? <EditTeacherPayment row={payment} teachers={teachers} accounts={t.data.accounts} today={t.data.today} onClose={() => setPayment(null)} onSaved={(date) => {
        setPayment(null);
        const paidMonth = date.slice(0, 7);
        if (paidMonth === month) reload();
        else onMonthChange(paidMonth);
      }} /> : null}
    </>
  );
}

function TeacherPayments({ rows, onEdit, onVoid }: { rows: PaymentRow[]; onEdit: (row: PaymentRow) => void; onVoid: (row: PaymentRow) => void }) {
  const [teacherId, setTeacherId] = useState("");
  const teachers = [...new Map(rows.map((r) => [r.teacherId, r.teacher]))].sort((a, b) => a[1].localeCompare(b[1], "es-MX"));
  const selected = teachers.some(([id]) => id === teacherId) ? teacherId : "";
  const filtered = selected ? rows.filter((r) => r.teacherId === selected) : rows;
  const payments = filtered.filter((r) => !r.voidedAt);
  const voided = filtered.filter((r) => r.voidedAt);
  const list = (items: PaymentRow[]) => (
    <ul className="teacher-payment-list">
      {items.map((r) => (
        <li key={r.id}>
          <div className="teacher-payment-info">
            <strong>{r.teacher}</strong>
            <span className="muted small"><time dateTime={r.date}>{dayLabel(r.date)}</time> · {METHOD[r.method]} · {r.paidFrom}</span>
            {r.weekStart ? <span className="muted small">Semana del {dayShort(r.weekStart)}</span> : null}
            {r.note ? <span className="muted small">{r.note}</span> : null}
          </div>
          <strong className="num">{money(r.amountCents)}</strong>
          {r.voidedAt ? null : <div className="teacher-payment-actions">
            <button type="button" className="ghost small" aria-label={`Editar pago a ${r.teacher} del ${dayLabel(r.date)}`} onClick={() => onEdit(r)}>Editar pago</button>
            <VoidButton ariaLabel={`Anular pago a ${r.teacher} del ${dayLabel(r.date)}`} onConfirm={() => onVoid(r)} />
          </div>}
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {teachers.length > 1 ? <label className="teacher-payment-filter"><span className="tag">Filtrar por maestra</span>
        <select value={selected} onChange={(e) => setTeacherId(e.target.value)}>
          <option value="">Todas las maestras</option>
          {teachers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label> : null}
      {payments.length ? list(payments) : <p className="muted">Sin pagos registrados{selected ? " para esta maestra" : ""}.</p>}
      {voided.length ? <details className="more"><summary>Pagos anulados ({voided.length})</summary>{list(voided)}</details> : null}
    </>
  );
}

function EditTeacherPayment({ row, teachers, accounts, today, onClose, onSaved }: { row: PaymentRow; teachers: Teacher[]; accounts: string[]; today: string; onClose: () => void; onSaved: (date: string) => void }) {
  const act = useAction();
  const reference = row.note?.replace(/(?:(?:^| · )Corrige [\w-]{8})+$/, "") ?? "";
  const [form, setForm] = useState({ amount: (row.amountCents / 100).toFixed(2), date: row.date, method: row.method, paidFrom: row.paidFrom, teacherId: row.teacherId, note: reference });
  const [saving, setSaving] = useState(false);
  const amountCents = pesos(form.amount);
  const changed = amountCents !== row.amountCents || form.date !== row.date || form.method !== row.method || form.paidFrom !== row.paidFrom || form.teacherId !== row.teacherId || form.note !== reference;
  const canSave = changed && amountCents > 0 && Number.isFinite(amountCents) && !!form.date && form.date <= today && !saving;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    const saved = await act(() => api("/admin/finance/correct", { method: "POST", body: { table: "payments", id: row.id,
      amountCents, date: form.date, method: form.method, paidFrom: form.paidFrom, teacherId: form.teacherId, note: form.note.trim() } }), "Pago actualizado");
    if (saved) onSaved(form.date);
    else setSaving(false);
  };
  return (
    <Modal title={`Editar pago a ${row.teacher}`} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Maestra del pago</span><select value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })}>
          {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        {row.weekStart ? <p className="muted small">Semana cubierta desde el {dayShort(row.weekStart)}</p> : null}
        <div className="form-row">
          <label><span className="tag">Monto pagado</span><input required autoFocus inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
          <label><span className="tag">Día del pago</span><input required type="date" max={today} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
        </div>
        <div className="form-row">
          <label><span className="tag">Forma de pago</span><select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            {Object.entries(METHOD).map(([method, label]) => <option key={method} value={method}>{label}</option>)}
          </select></label>
          <label><span className="tag">Cuenta de origen</span><select value={form.paidFrom} onChange={(e) => setForm({ ...form, paidFrom: e.target.value })}>
            {[...new Set([...accounts, row.paidFrom])].map((account) => <option key={account} value={account}>{account}</option>)}
          </select></label>
        </div>
        <label><span className="tag">Referencia o persona que recibió el pago</span><input maxLength={160} placeholder="Opcional" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
        <p className="muted small">La corrección se refleja en Nómina y en Flujo de caja. El registro anterior queda en Pagos anulados.</p>
        <button type="submit" className="primary" disabled={!canSave}>{saving ? "Guardando…" : "Guardar cambios"}</button>
      </form>
    </Modal>
  );
}

// "Registrar clase", "Agregar maestra" and "Tarifa por asistencia", shown on the
// weekly payroll (Nómina → Semana). The forms stay here, next to the month view
// that also uses them.
export function TeacherTools({ onSaved }: { onSaved: () => void }) {
  const month = todayLocal().slice(0, 7);
  const t = useLoad<{ teachers: Teacher[]; tiers: Tier[]; accounts: string[]; today: string }>(`/admin/finance/teachers?month=${month}`);
  const [modal, setModal] = useState<null | "class" | "teacher" | "tiers">(null);
  const active = (t.data?.teachers ?? []).filter((x) => x.active);
  const saved = () => { t.reload(); onSaved(); };
  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal("class")} disabled={!active.length}>Registrar clase</button>
        <button className="ghost small" onClick={() => setModal("teacher")} disabled={!t.data}>Agregar maestra</button>
        <button className="ghost small" onClick={() => setModal("tiers")} disabled={!t.data}>Tarifa por asistencia</button>
      </div>
      {t.data && modal === "class" ? <ClassForm month={month} teachers={active} tiers={t.data.tiers} onClose={() => setModal(null)} onSaved={saved} /> : null}
      {t.data && modal === "teacher" ? <TeacherForm tiers={t.data.tiers} today={t.data.today} onClose={() => setModal(null)} onSaved={() => { setModal(null); saved(); }} /> : null}
      {t.data && modal === "tiers" ? <TiersForm tiers={t.data.tiers} onClose={() => setModal(null)} onSaved={() => { setModal(null); saved(); }} /> : null}
    </>
  );
}

// Stays open after saving so reception can log a whole day of classes in a row.
function ClassForm({ month, teachers, tiers, initial, onClose, onSaved }: { month: string; teachers: Teacher[]; tiers: Tier[]; initial?: Teacher; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ teacherId: initial?.id ?? teachers[0]?.id ?? "", date: defaultDay(month), time: "", people: "", cancelled: false, amount: "" });
  const [log, setLog] = useState<string[]>([]);
  const teacher = teachers.find((x) => x.id === f.teacherId);
  const people = f.people === "" ? null : Number(f.people);
  // A specific amount agreed for this class, instead of the tiers or the rate.
  const custom = f.cancelled || f.amount.trim() === "" ? null : pesos(f.amount);
  const preview = !teacher ? null
    : f.cancelled ? 0
    : custom !== null ? custom
    : teacher.scheme === "per_class_tiered" ? null
    : teacher.scheme === "per_class_flat" ? teacher.rateCents
    : null;
  // Without a head count yet (a class ahead of time, or one whose count comes later) it is
  // scheduled for that day instead: it shows in Clases, where the count is recorded.
  const plan = !f.cancelled && (f.date > todayLocal() || (people === null && custom === null));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(
      () => plan
        ? api("/staff/classes/extra", { method: "POST", body: { teacherId: f.teacherId, date: f.date, time: f.time } })
          .then(() => setLog((l) => [`${teacher?.name} · ${dayLabel(f.date)} ${ampm(f.time)} · agendada, falta registrar personas`, ...l]))
        : api<{ payCents: number }>("/admin/finance/classes", { method: "POST", body: { teacherId: f.teacherId, date: f.date, time: f.time || null, people: f.cancelled ? null : people, cancelled: f.cancelled, payCents: custom } })
          .then((r) => setLog((l) => [`${teacher?.name} · ${dayLabel(f.date)} ${f.time} · ${money(r.payCents)}`, ...l])),
      plan ? "Clase agendada" : "Clase registrada",
      () => { setF({ ...f, time: "", people: "", cancelled: false, amount: "" }); onSaved(); },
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
              {(f.time && !HOURS.includes(f.time) ? [...HOURS, f.time].sort() : HOURS).map((h) => <option key={h} value={h}>{ampm(h)}</option>)}
            </select>
          </label>
          <label><span className="tag">Personas <span className="muted">· opcional</span></span><input type="number" inputMode="numeric" min={0} max={studioBeds} placeholder="Aún no se sabe" disabled={f.cancelled || f.date > todayLocal()} value={f.cancelled || f.date > todayLocal() ? "" : f.people} onChange={(e) => setF({ ...f, people: e.target.value })} /></label>
        </div>
        <label><span className="tag">Monto específico <span className="muted">· opcional, si esta clase no paga lo de siempre</span></span><input inputMode="decimal" placeholder="Lo del tabulador o la tarifa" disabled={f.cancelled || f.date > todayLocal()} value={f.cancelled || f.date > todayLocal() ? "" : f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label className="toggle"><input type="checkbox" checked={f.cancelled} onChange={(e) => setF({ ...f, cancelled: e.target.checked })} /> Se canceló antes (paga $0)</label>
        <p className="muted hint">
          {teacher ? schemeText(teacher) : ""}
          {plan ? " · Sin personas todavía: se agenda para ese día y aparece en Clases, donde se registra cuántas llegaron." : preview !== null ? <> · Esta clase paga <strong>{money(preview)}</strong></> : teacher?.scheme === "weekly_fixed" ? " · El sueldo se suma una vez por semana, con su primera clase." : teacher?.scheme === "per_class_tiered" ? " · El servidor calcula el pago con la tabla vigente para esa fecha." : ""}
        </p>
        <button type="submit" className="primary">{plan ? "Agendar clase" : "Guardar clase"}</button>
      </form>
      {log.length ? <ul className="changes">{log.map((l, i) => <li key={i}><Check className="inline-icon" aria-hidden /> {l}</li>)}</ul> : null}
    </Modal>
  );
}

// Pick from a catalog kept in D1 (expense categories, accounts money leaves
// from) or add a new entry: a list that opens like any select, with "Agregar"
// at the end revealing a text field. The server matches names case-insensitively.
const NEW_ENTRY = "__new__";
function CatalogSelect({ label, noun, options, value, onChange, hint }: { label: string; noun: string; options: string[]; value: string; onChange: (v: string) => void; hint?: string }) {
  const known = options.some((o) => o.toLowerCase() === value.trim().toLowerCase());
  const [adding, setAdding] = useState(!known && value !== "");
  return (
    <>
      <label><span className="tag">{label}</span>
        <select required value={adding ? NEW_ENTRY : known ? options.find((o) => o.toLowerCase() === value.trim().toLowerCase()) : ""}
          onChange={(e) => { const add = e.target.value === NEW_ENTRY; setAdding(add); onChange(add ? "" : e.target.value); }}>
          {!known && !adding ? <option value="" disabled>Elige…</option> : null}
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value={NEW_ENTRY}>+ Agregar {noun}…</option>
        </select>
        {hint && !adding ? <span className="muted hint">{hint}</span> : null}
      </label>
      {adding ? (
        <label><span className="tag">Nombre de la {noun}</span>
          <input required autoFocus maxLength={40} value={value} onChange={(e) => onChange(e.target.value)} />
          {hint ? <span className="muted hint">{hint}</span> : null}
        </label>
      ) : null}
    </>
  );
}

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export function TeacherForm({ teacher, tiers, today, onClose, onSaved }: { teacher?: Teacher; tiers: Tier[]; today: string; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [personal, setPersonal] = useState(!!teacher?.tiers);
  const [startsOn, setStartsOn] = useState(teacher?.tiersFrom ?? today);
  const [payTiers, setPayTiers] = useState((teacher?.tiers ?? tiers).map((t) => ({ minPeople: String(t.minPeople), amount: String(t.rateCents / 100) })));
  const [f, setF] = useState({ name: teacher?.name ?? "", scheme: (teacher ? (isUnpaid(teacher) ? "unpaid" : teacher.scheme) : "per_class_tiered") as FormScheme, rate: teacher?.rateCents ? String(teacher.rateCents / 100) : "", active: teacher ? !!teacher.active : true, balanceFrom: teacher && teacher.balanceFrom > "0000-01-01" ? teacher.balanceFrom : "", bMonth: teacher?.birthday?.slice(0, 2) ?? "", bDay: teacher?.birthday?.slice(3) ?? "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const scheme = f.scheme === "unpaid" ? "per_class_flat" : f.scheme;
    const rateCents = f.scheme === "unpaid" ? 0 : f.scheme === "per_class_tiered" ? null : centsOrNull(f.rate);
    const body = { name: f.name, scheme, rateCents, active: f.active, balanceFrom: f.balanceFrom || "0000-01-01", birthday: f.bMonth && f.bDay ? `${f.bMonth}-${f.bDay}` : null,
      ...(scheme === "per_class_tiered" ? { tiersFrom: startsOn, tiers: personal ? payTiers.map((t) => ({ minPeople: t.minPeople.trim() ? Number(t.minPeople) : -1, rateCents: centsOrNull(t.amount) })) : null } : {}),
    };
    if (busy) return;
    setBusy(true);
    void act(() => (teacher ? api(`/admin/finance/teachers/${teacher.id}`, { method: "PATCH", body }) : api("/admin/finance/teachers", { method: "POST", body })), teacher ? "Cambios guardados" : "Maestra agregada", onSaved).finally(() => setBusy(false));
  };
  return (
    <Modal title={teacher ? `Editar a ${teacher.name}` : "Agregar maestra"} onClose={() => { if (!busy) onClose(); }}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Nombre</span><input name="name" maxLength={40} required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="seg kind" role="radiogroup" aria-label="Forma de pago">
          {FORM_SCHEMES.map((s) => (
            <button key={s.key} type="button" role="radio" aria-checked={f.scheme === s.key} className={f.scheme === s.key ? "on" : ""} onClick={() => setF({ ...f, scheme: s.key })}>{s.label}</button>
          ))}
        </div>
        {f.scheme === "per_class_tiered" ? (
          <fieldset>
            <legend>Tarifa por asistencia</legend>
            <label className="toggle"><input type="checkbox" checked={personal} onChange={(e) => setPersonal(e.target.checked)} /> Tabla propia de esta maestra</label>
            <label>Vigente desde<input type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></label>
            {personal ? <>
              <p className="muted hint">Incluye 0 asistentes. Cada rango paga el monto indicado desde ese mínimo de personas.</p>
              {payTiers.map((t, i) => <div className="form-row" key={i}>
                <label>Desde cuántas personas<input type="number" required min={0} max={100} step={1} value={t.minPeople} onChange={(e) => setPayTiers(payTiers.map((r, n) => n === i ? { ...r, minPeople: e.target.value } : r))} /></label>
                <label>Pago por clase ($)<input inputMode="decimal" required value={t.amount} onChange={(e) => setPayTiers(payTiers.map((r, n) => n === i ? { ...r, amount: e.target.value } : r))} /></label>
                <button type="button" className="ghost" onClick={() => setPayTiers(payTiers.filter((_, n) => n !== i))}>Quitar rango</button>
              </div>)}
              <button type="button" className="ghost" disabled={payTiers.length >= 10} onClick={() => setPayTiers([...payTiers, { minPeople: "", amount: "" }])}>Agregar rango</button>
            </> : <p className="muted hint">Tabla general: {tierText(tiers)}.</p>}
          </fieldset>
        ) : f.scheme === "unpaid" ? (
          <p className="muted hint">Sus clases se registran para el horario, la asistencia y las estadísticas, pero pagan $0.</p>
        ) : (
          <label><span className="tag">{f.scheme === "weekly_fixed" ? "Sueldo por semana" : "Pago por clase"}</span><input required inputMode="decimal" placeholder="$" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
        )}
        <div className="form-row">
          <label><span className="tag">Cumpleaños · día <span className="muted">(opcional)</span></span><select value={f.bDay} onChange={(e) => setF({ ...f, bDay: e.target.value })}><option value="">—</option>{Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")).map((d) => <option key={d} value={d}>{Number(d)}</option>)}</select></label>
          <label><span className="tag">Mes</span><select value={f.bMonth} onChange={(e) => setF({ ...f, bMonth: e.target.value })}><option value="">—</option>{MONTHS_ES.map((m, i) => <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>)}</select></label>
        </div>
        {f.scheme === "weekly_fixed" ? <p className="muted hint">Se le debe la semana completa en cuanto se registra su primera clase de esa semana (lunes a domingo).</p> : null}
        {teacher ? (
          <>
            <label><span className="tag">Llevar su saldo desde <span className="muted">(opcional)</span></span><input type="date" value={f.balanceFrom} onChange={(e) => setF({ ...f, balanceFrom: e.target.value })} /><span className="muted hint">Las clases y pagos anteriores siguen en los reportes, pero no cuentan para lo que se le debe.</span></label>
            <label className="toggle"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activa</label>
            <p className="muted hint">La tarifa por asistencia recalcula las clases desde la fecha indicada. Los pagos realizados y los importes manuales se conservan.</p>
          </>
        ) : null}
        <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : teacher ? "Guardar cambios" : "Agregar maestra"}</button>
        {teacher && <>
          <p className="muted hint">Solo se puede eliminar si no tiene clases, pagos, horarios ni accesos vinculados. Si tiene historial, desactívala.</p>
          <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>Eliminar maestra</button>
        </>}
      </form>
      {teacher && confirmDelete ? (
        <ConfirmModal
          title={`Eliminar a ${teacher.name}`}
          body={`¿Eliminar definitivamente a ${teacher.name}? Esta acción no se puede deshacer.`}
          confirmLabel="Sí, eliminar"
          danger
          busy={busy}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => {
            setBusy(true);
            void act(() => api(`/admin/finance/teachers/${teacher.id}`, { method: "DELETE" }), "Maestra eliminada", () => { setConfirmDelete(false); onSaved(); }).finally(() => setBusy(false));
          }}
        />
      ) : null}
    </Modal>
  );
}

// Classes start on the hour, 5 am to 9 pm; a value already saved off the hour (7:30) is kept as an option.
const HOURS = Array.from({ length: 17 }, (_, i) => `${String(i + 5).padStart(2, "0")}:00`);
const ampm = (t: string) => clock(t);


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

interface Source { id: string; name: string; kind: "platform" | "other"; visitRateCents: number | null; visitNetCents: number | null; payDay: number | null; classRateCents: number | null; expectedCents: number; classes: number | null; active: number }
interface IncomeRow { id: string; sourceId: string; source: string; kind: string; period: string; receivedOn: string | null; amountCents: number; visits: number | null; note: string | null; voidedAt: string | null }

// The month's totals, shared by Ingresos, Gastos, Resumen and Inicio (server: monthTotals).
interface MonthTotals {
  income: { platforms: number; other: number; counter: number; counterSales: number; invoices: number; estimated: number; platformFees: number; counterFees: number; total: number };
  expenses: { teachers: number; fixed: number; variable: number; total: number };
  result: number;
  platforms: PlatformIncome[];
}
type PlatformBasis = "collected" | "invoiced" | "classes" | "visits" | "none";
interface PlatformIncome { sourceId: string; name: string; visits: number; classes: number; visitRateCents: number | null; visitNetCents: number | null; collectedCents: number; openInvoiceCents: number; estimateCents: number; basis: PlatformBasis}
// Where a platform's month comes from: collected, or how the estimate was worked out.
const basisLabel = (p: PlatformIncome) => ({
  collected: "Cobrado",
  invoiced: "Estimado: factura por cobrar",
  classes: `Estimado: ${plural(p.classes, "clase", "clases")} × tarifa`,
  visits: `Estimado: ${plural(p.visits, "visita", "visitas")} × ${p.visitNetCents ? `${money(p.visitNetCents)} neto` : p.visitRateCents ? money(p.visitRateCents) : "tarifa"}`,
  none: p.visits ? "Sin tarifa para estimar" : "Sin visitas ni cobro",
})[p.basis];
type InvoiceStatus = "open" | "linked" | "same_day" | "counted";
interface MonthInvoice { id: string; issuedOn: string; period: string; customer: string; platform: string; concept: string | null; uuid: string | null; paidOn: string | null; subtotalCents: number; withheldCents: number; totalCents: number; status: InvoiceStatus }
interface Billing { platform: string; issuedCents: number; issued: number; collectedCents: number; collected: number; openCents: number; open: number; lastPaidOn: string | null }
interface IncomeData { sources: Source[]; entries: IncomeRow[]; previous: { sourceId: string; amountCents: number }[]; invoices: MonthInvoice[]; billing: Billing[]; counter: { day: string; sales: number; cents: number }[]; totals: MonthTotals }
const INVOICE_STATUS: Record<InvoiceStatus, { label: string; cls: string; title: string }> = {
  open: { label: "Por cobrar", cls: "chip state-open", title: "Aún no se cobra; no suma al mes" },
  linked: { label: "En Ingresos", cls: "chip state-ok", title: "Ligada a un ingreso registrado: se cuenta una sola vez" },
  same_day: { label: "Depósito ya registrado", cls: "chip state-ok", title: "Hay un ingreso de la misma plataforma recibido ese día: se cuenta ese, no la factura" },
  counted: { label: "Sumada al mes", cls: "chip state-added", title: "Cobrada sin ingreso registrado: el total de la factura se suma a los ingresos del mes en que se cobró" },
};

function Income({ month }: { month: string }) {
  const voidRow = useVoid();
  const { data, error, reload } = useLoad<IncomeData>(`/admin/finance/income?month=${month}`);
  const [modal, setModal] = useState<null | { kind: "entry"; source?: Source } | { kind: "source"; source?: Source }>(null);
  useEffect(() => {
    if (data && consumeNewParam()) setModal({ kind: "entry" });
  }, [data]);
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
  const t = data.totals.income;
  const prev = new Map(data.previous.map((p) => [p.sourceId, p.amountCents]));
  const sources = data.sources.filter((x) => x.active);
  const short = { month: "long" } as const;
  const billed = data.billing.reduce((n, b) => n + b.issuedCents, 0);
  const collected = data.billing.reduce((n, b) => n + b.collectedCents, 0);
  const open = data.billing.reduce((n, b) => n + b.openCents, 0);

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "entry" })}>Registrar ingreso</button>
        <button className="ghost small" onClick={() => setModal({ kind: "source" })}>Agregar plataforma u origen</button>
        {data.entries.some((e) => !e.voidedAt) ? (
          <button
            type="button"
            className="ghost small icon-label-btn no-print"
            onClick={() => downloadCsv(
              `slou-ingresos-${month}.csv`,
              ["Fecha", "Origen", "Visitas", "Monto (MXN)", "Nota"],
              data.entries.filter((e) => !e.voidedAt).map((e) => [e.receivedOn ?? "", e.source, e.visits ?? "", (e.amountCents / 100).toFixed(2), e.note ?? ""]),
            )}
          >
            <Download aria-hidden />Exportar CSV
          </button>
        ) : null}
      </div>
      <div className="kpis">
        <div className="kpi feature"><span className="tag">Ingresos del mes</span><strong>{money(t.total)}</strong><span className="muted">Lo que cuenta el balance</span></div>
        <div className="kpi"><span className="tag">Plataformas y convenios</span><strong>{money(t.platforms + t.invoices + t.estimated)}</strong>
          <span className="muted">{t.estimated ? `incluye ${money(t.estimated)} estimado, aún sin cobrar` : t.invoices ? `incluye ${money(t.invoices)} de facturas cobradas sin registrar` : "Todo cobrado"}</span></div>
        <div className="kpi"><span className="tag">Front Desk</span><strong>{money(t.counter)}</strong><span className="muted">{plural(t.counterSales, "venta", "ventas")} · se suma solo</span></div>
        <div className="kpi"><span className="tag">Otros ingresos</span><strong>{money(t.other)}</strong><span className="muted">Clases privadas y demás</span></div>
      </div>

      <section className="panel">
        <h2>Ingreso por plataforma · {monthName(month, short)}</h2>
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr><th>Plataforma</th><th className="num">Visitas</th><th className="num">Cobrado</th><th className="num">Estimado</th><th>De dónde sale</th></tr></thead>
            <tbody>
              {data.totals.platforms.map((p) => (
                <tr key={p.sourceId}>
                  <td>{p.name}</td>
                  <td className="num">{p.classes ? plural(p.classes, "clase", "clases") : p.visits || "—"}</td>
                  <td className="num">{p.collectedCents ? money(p.collectedCents) : "—"}</td>
                  <td className="num">{p.estimateCents ? money(p.estimateCents) : "—"}</td>
                  <td><span className={p.basis === "collected" ? "chip state-ok" : p.basis === "none" ? "chip" : "chip state-open"}>{basisLabel(p)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted hint">Mientras una plataforma no tenga cobro registrado en el mes, el estado de resultados lleva su estimado y se actualiza solo con cada visita o clase: factura por cobrar si ya se emitió; si no, clases × tarifa del convenio o visitas × tarifa (con IVA). El estimado es el depósito: con IVA y menos las retenciones de esa plataforma. En cuanto se registra el ingreso o se cobra la factura, se usa lo cobrado y el estimado desaparece.</p>
      </section>

      <section className="panel">
        <div className="panel-head-row">
          <h2>Facturación de {monthName(month, short)}</h2>
          <a className="link small" href={`/admin/finanzas/facturas?mes=${month}`}>Ir a Facturas</a>
        </div>
        {data.invoices.length === 0 ? <p className="muted">Sin facturas de este mes ni por cobrar.</p> : (
          <>
            <div className="mini-stats">
              <div><span className="tag">Facturado del mes</span><strong>{money(billed)}</strong></div>
              <div><span className="tag">Cobrado en el mes</span><strong>{money(collected)}</strong></div>
              <div><span className="tag">Por cobrar</span><strong className={open ? "warn-text" : ""}>{money(open)}</strong></div>
            </div>
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Plataforma</th><th className="num">Facturado</th><th className="num">Cobrado</th><th className="num">Por cobrar</th></tr></thead>
                <tbody>
                  {data.billing.map((b) => (
                    <tr key={b.platform}>
                      <td>{b.platform}</td>
                      <td className="num">{b.issued ? money(b.issuedCents) : "—"}{b.issued ? <span className="muted block">{plural(b.issued, "factura", "facturas")}</span> : null}</td>
                      <td className="num">{b.collected ? money(b.collectedCents) : "—"}{b.lastPaidOn ? <span className="muted block">pagó el {dayLabel(b.lastPaidOn)}</span> : null}</td>
                      <td className="num">{b.open ? money(b.openCents) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-wrap">
              <table className="data compact invoice-list">
                <thead><tr><th>Factura</th><th>Del mes</th><th className="num">Total</th><th>Pago</th><th>Cuenta</th></tr></thead>
                <tbody>
                  {data.invoices.map((r) => {
                    const st = INVOICE_STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <td>{r.platform}<span className="muted block">{r.concept ?? r.customer} · emitida {dayLabel(r.issuedOn)}</span></td>
                        <td>{Cap(monthName(r.period, { month: "short", year: "numeric" })).replace(" ", "\u00a0")}</td>
                        <td className="num">{money(r.totalCents)}{r.withheldCents ? <span className="muted block">subtotal {money(r.subtotalCents)}</span> : null}</td>
                        <td>{r.paidOn ? dayLabel(r.paidOn) : "—"}</td>
                        <td><span className={st.cls} title={st.title}>{st.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted hint">Total = lo que deposita la plataforma (con IVA y menos retenciones). Una factura cobrada cuenta en el mes al que corresponde (como el ingreso que crea al cobrarse) y una sola vez: si está ligada a un ingreso, o hay un depósito de esa plataforma ese mismo día, se cuenta el ingreso.</p>
          </>
        )}
      </section>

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
                {x.classRateCents != null ? <span className="block">{x.classes ?? 0} clases · <strong>{money(x.expectedCents)}</strong> por cobrar</span> : null}
                {cur?.visits ? `${cur.visits} visitas · ` : ""}
                {before ? `mes anterior ${money(before)}` : "sin dato del mes anterior"}
                {delta !== null ? <span className={delta < 0 ? "neg" : "pos"}> {delta > 0 ? "▲" : delta < 0 ? "▼" : ""}{Math.abs(delta)}%</span> : null}
              </span>
            </button>
          );
        })}
      </div>

      <section className="panel">
        <div className="panel-head-row">
          <h2>Front Desk · {monthName(month, short)}</h2>
          <strong className="num">{money(t.counter)}</strong>
        </div>
        {data.counter.length === 0 ? <p className="muted">Sin ventas en el mes. Se registran en Nueva venta y se suman solas.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Día</th><th className="num">Ventas</th><th className="num">Monto</th></tr></thead>
              <tbody>{data.counter.map((d) => <tr key={d.day}><td>{dayLabel(d.day)}</td><td className="num">{d.sales}</td><td className="num">{money(d.cents)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Ingresos registrados en {monthName(month, short)}</h2>
        {data.entries.length === 0 ? <p className="muted">Toca una plataforma para registrar lo que pagó este mes.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Origen</th><th>Recibido</th><th className="num">Visitas</th><th className="num">Monto</th><th /></tr></thead>
              <tbody>
                {data.entries.map((r) => (
                  <tr key={r.id} className={r.voidedAt ? "voided" : ""}>
                    <td>{r.source}{r.note ? <span className="muted block">{r.note}</span> : null}</td>
                    <td>{dayLabel(r.receivedOn)}</td><td className="num">{r.visits ?? "—"}</td><td className="num">{money(r.amountCents)}</td>
                    <td>{r.voidedAt ? <span className="muted">Anulado</span> : <VoidButton onConfirm={() => voidRow(`/admin/finance/income/${r.id}`, "Ingreso anulado", reload)} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modal?.kind === "entry" ? <IncomeForm month={month} sources={sources} initial={modal.source} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} onRates={(x) => setModal({ kind: "source", source: x })} /> : null}
      {modal?.kind === "source" ? <SourceForm source={modal.source} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
    </>
  );
}

function IncomeForm({ month, sources, initial, onClose, onSaved, onRates }: { month: string; sources: Source[]; initial?: Source; onClose: () => void; onSaved: () => void; onRates: (x: Source) => void }) {
  const act = useAction();
  const expected = (x?: Source) => (x?.classRateCents && x.classes ? String(x.expectedCents / 100) : "");
  // Platforms pay a month in arrears: registering in the current month, the payment is for the one before.
  const current = month === todayLocal().slice(0, 7);
  const [f, setF] = useState({ sourceId: initial?.id ?? sources[0]?.id ?? "", amount: expected(initial), visits: "", receivedOn: current ? todayLocal() : "", note: "", period: "" });
  const source = sources.find((x) => x.id === f.sourceId);
  const paysLater = source?.kind === "platform" && !!source.payDay;
  const period = f.period || (paysLater && current ? shift(month, -1) : month);
  // What lands in the bank per visit: the net rate when the platform keeps a commission, else the rate.
  const perVisit = source?.visitNetCents ?? source?.visitRateCents ?? null;
  const setVisits = (v: string) => setF((cur) => ({ ...cur, visits: v, amount: perVisit && v ? String((Number(v) * perVisit) / 100) : cur.amount }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/finance/income", { method: "POST", body: { sourceId: f.sourceId, period, amountCents: pesos(f.amount), visits: f.visits ? Number(f.visits) : null, receivedOn: f.receivedOn || null, note: f.note || null } }), "Ingreso registrado", onSaved);
  };
  return (
    <Modal title="Registrar ingreso" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Origen</span>
          <select value={f.sourceId} onChange={(e) => setF({ ...f, sourceId: e.target.value })}>{sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>
        <div className="form-row">
          <label><span className="tag">Visitas <span className="muted">(opcional)</span></span><input type="number" min={0} value={f.visits} onChange={(e) => setVisits(e.target.value)} /></label>
          <label><span className="tag">Monto</span><input required inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        </div>
        {source?.kind === "platform" ? (
          <p className="muted hint">
            {perVisit ? <>{source.name} deposita {money(perVisit)} por visita{source.visitNetCents && source.visitRateCents ? <> ({money(source.visitRateCents)} con IVA, menos su comisión)</> : null}: escribe las visitas y el monto se calcula solo. </> : <>{source.name} no tiene tarifa por visita. </>}
            <button type="button" className="link" onClick={() => onRates(source)}>Cambiar tarifa</button>
          </p>
        ) : null}
        <label><span className="tag">¿Qué mes paga?</span>
          <select value={period} onChange={(e) => setF({ ...f, period: e.target.value })}>
            {[shift(month, -1), month].map((m) => <option key={m} value={m}>{Cap(monthName(m))}</option>)}
          </select>
        </label>
        <label><span className="tag">Día que llegó el dinero <span className="muted">(opcional)</span></span><input type="date" value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></label>
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <p className="muted hint">Cuenta en {monthName(period)}, el mes que paga, aunque haya llegado después; el día que llegó es el que cuenta en el flujo de caja.</p>
        <button type="submit" className="primary">Guardar ingreso</button>
      </form>
    </Modal>
  );
}

function SourceForm({ source, onClose, onSaved }: { source?: Source; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const pesosOf = (c: number | null | undefined) => (c != null ? String(c / 100) : "");
  const [f, setF] = useState({ name: source?.name ?? "", kind: source?.kind ?? "platform", rate: pesosOf(source?.visitRateCents), net: pesosOf(source?.visitNetCents), payDay: source?.payDay ? String(source.payDay) : "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const rates = { visitRateCents: centsOrNull(f.rate), visitNetCents: f.kind === "platform" ? centsOrNull(f.net) : null };
    if (source) act(() => api(`/admin/finance/sources/${source.id}`, { method: "PATCH", body: { ...rates, ...(f.kind === "platform" ? { payDay: f.payDay ? Number(f.payDay) : null } : {}) } }), "Tarifa guardada", onSaved);
    else act(() => api("/admin/finance/sources", { method: "POST", body: { name: f.name, kind: f.kind, ...rates } }), "Origen agregado", onSaved);
  };
  return (
    <Modal title={source ? `Tarifa de ${source.name}` : "Agregar origen de ingreso"} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        {source ? null : (
          <>
            <label><span className="tag">Nombre</span><input required autoFocus value={f.name} placeholder="Ej. ClassPass" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <div className="seg kind" role="radiogroup" aria-label="Tipo">
              <button type="button" role="radio" aria-checked={f.kind === "platform"} className={f.kind === "platform" ? "on" : ""} onClick={() => setF({ ...f, kind: "platform" })}>Plataforma</button>
              <button type="button" role="radio" aria-checked={f.kind === "other"} className={f.kind === "other" ? "on" : ""} onClick={() => setF({ ...f, kind: "other" })}>Otro ingreso</button>
            </div>
          </>
        )}
        <div className="form-row">
          <label><span className="tag">Pago por visita, con IVA <span className="muted">(opcional)</span></span><input autoFocus={!!source} inputMode="decimal" placeholder="$" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
          {f.kind === "platform" ? <label><span className="tag">Neto que deposita <span className="muted">(opcional)</span></span><input inputMode="decimal" placeholder="$" value={f.net} onChange={(e) => setF({ ...f, net: e.target.value })} /></label> : null}
        </div>
        {source && f.kind === "platform" ? <label><span className="tag">Paga a más tardar el día <span className="muted">(del mes siguiente)</span></span><input type="number" min={1} max={28} placeholder="Ej. 15" value={f.payDay} onChange={(e) => setF({ ...f, payDay: e.target.value })} /></label> : null}
        {f.kind === "platform" ? <p className="muted hint">Llena el neto si la plataforma cobra comisión: el estimado del mes usa visitas × neto. Sin neto, se calcula con la tarifa menos las retenciones de su cliente fiscal. Los ingresos ya registrados no cambian.</p> : null}
        <button type="submit" className="primary">{source ? "Guardar tarifa" : "Agregar"}</button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Gastos

interface Recurring { id: string; name: string; expectedCents: number | null; active: number; autoFrom: string | null; everyMonths: number; cycleFrom: string | null; due: number; dueDay: number | null; categoryId: string | null; category: string; accountId: string | null; paidFrom: string; unconfirmedId: string | null; paidOn: string | null; paidCents: number; settledCents: number; lastCents: number | null }
interface ExpenseRow { id: string; kind: "fixed" | "variable"; recurringId: string | null; category: string; categoryId: string | null; concept: string; period: string; spentOn: string | null; amountCents: number; paidFrom: string; accountId: string | null; note: string | null; vatCents: number | null; voidedAt: string | null }
interface CatalogItem { id: string; name: string }
interface ExpensesData { totals: MonthTotals; fixed: { expectedCents: number; bookedCents: number; settledCents: number; pendingCents: number; withoutAmount: number }; defaultCategory: string; recurring: Recurring[]; entries: ExpenseRow[]; catalog: { categories: CatalogItem[]; accounts: CatalogItem[] } }

function Expenses({ month }: { month: string }) {
  const voidRow = useVoid();
  const [filter, setFilter] = useState({ categoryId: "", accountId: "" });
  const [q, setQ] = useState("");
  // Movements can be narrowed by category and account; the server filters by catalog id.
  const query = new URLSearchParams({ month, ...(filter.categoryId ? { categoryId: filter.categoryId } : {}), ...(filter.accountId ? { accountId: filter.accountId } : {}) });
  const { data, error, reload } = useLoad<ExpensesData>(`/admin/finance/expenses?${query}`);
  const [modal, setModal] = useState<
    | null
    | { kind: "expense"; item?: Recurring }
    | { kind: "adjust"; item: Recurring }
    | { kind: "confirm"; item: Recurring; row: ExpenseRow | null }
    | { kind: "edit"; row: ExpenseRow }
  >(null);
  const [vatFor, setVatFor] = useState<ExpenseRow | null>(null);
  useEffect(() => {
    if (data && consumeNewParam()) setModal({ kind: "expense" });
  }, [data]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;
  const fixedCategory = data.defaultCategory;
  const searchTerm = q.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const matchesExpense = (e: ExpenseRow) => !searchTerm || `${e.concept} ${e.category} ${e.paidFrom} ${e.note ?? ""}`.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().includes(searchTerm);
  const filtered = !!(filter.categoryId || filter.accountId || searchTerm);
  const recurring = data.recurring.filter((r) => r.active);
  const live = data.entries.filter((e) => !e.voidedAt && matchesExpense(e));
  const voided = data.entries.filter((e) => !!e.voidedAt && matchesExpense(e));
  const variable = live.filter((e) => e.kind === "variable");
  // Totals come from the server (never filtered); the movements below may be.
  const { totals: tt, fixed } = data;
  // Automatic only from its start month; before that it behaves like a manual one.
  const isAuto = (r: Recurring) => !!r.autoFrom && r.autoFrom <= month;
  const pending = recurring.filter((r) => r.due && r.settledCents === 0);
  const byCategory = [...variable.reduce((m, e) => m.set(e.category, (m.get(e.category) ?? 0) + e.amountCents), new Map<string, number>())]
    .map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const shownTotal = live.reduce((n, e) => n + e.amountCents, 0);
  const short = { month: "long" } as const;
  const paidShare = fixed.expectedCents ? Math.min(100, Math.round((fixed.settledCents / fixed.expectedCents) * 100)) : 0;
  const categories = data.catalog.categories.map((x) => x.name);
  const accounts = data.catalog.accounts.map((x) => x.name);

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "expense" })}>Registrar gasto</button>
        {live.length ? (
          <button
            type="button"
            className="ghost small icon-label-btn no-print"
            onClick={() => downloadCsv(
              `slou-gastos-${month}.csv`,
              ["Fecha", "Tipo", "Categoría", "Concepto", "Nota", "Cuenta", "Monto (MXN)", "IVA (MXN)"],
              live.map((r) => [r.spentOn ?? "Sin confirmar", r.kind === "fixed" ? "Fijo" : "Variable", r.category, r.concept, r.note ?? "", r.paidFrom, (r.amountCents / 100).toFixed(2), r.vatCents != null ? (r.vatCents / 100).toFixed(2) : ""]),
            )}
          >
            <Download aria-hidden />Exportar CSV
          </button>
        ) : null}
      </div>
      {!filtered ? (
        <>
          <div className="kpis">
            <div className={tt.result >= 0 ? "kpi feature" : "kpi feature negative"}><span className="tag">Balance del mes</span><strong>{money(tt.result)}</strong><span className="muted">Ingresos menos gastos y nómina</span></div>
            <div className="kpi"><span className="tag">Gastos fijos</span><strong>{money(tt.expenses.fixed)}</strong><span className="muted">{pending.length ? `${pending.length} por pagar` : "Todos pagados"}</span></div>
            <div className="kpi"><span className="tag">Gastos variables</span><strong>{money(tt.expenses.variable)}</strong><span className="muted">{plural(variable.length, "compra", "compras")}</span></div>
            <div className="kpi"><span className="tag">Nómina pagada</span><strong>{money(tt.expenses.teachers)}</strong><span className="muted">Pagos a maestras del mes</span></div>
          </div>

          <section className="panel statement">
            <h2>Balance de {monthName(month)}</h2>
            <div className="statement-scroll" role="region" aria-label="Balance del mes" tabIndex={0}><table className="data statement-table">
              <tbody>
                <Line label="Ingresos" cents={tt.income.total} strong />
                {tt.income.platforms + tt.income.invoices + tt.income.estimated ? <Line label="Plataformas y convenios" cents={tt.income.platforms + tt.income.invoices + tt.income.estimated - tt.income.platformFees} indent note={[tt.income.estimated ? `${money(tt.income.estimated)} estimado` : null, tt.income.platformFees ? "neto de comisiones de tarjeta" : null].filter(Boolean).join(" · ") || undefined} /> : null}
                {tt.income.counter ? <Line label="Front Desk" cents={tt.income.counter - tt.income.counterFees} indent note={tt.income.counterFees ? "neto de comisión de tarjeta" : undefined} /> : null}
                {tt.income.other ? <Line label="Otros ingresos" cents={tt.income.other} indent /> : null}
                <Line label="Nómina de maestras" cents={-tt.expenses.teachers} strong />
                <Line label="Gastos fijos" cents={-tt.expenses.fixed} strong />
                <Line label="Gastos variables" cents={-tt.expenses.variable} strong />
                <tr className={tt.result >= 0 ? "bottom-line" : "bottom-line negative"}><td>Balance</td><td className="num">{money(tt.result)}</td></tr>
              </tbody>
            </table></div>
            <p className="muted hint">Igual que el Resumen: nómina = lo pagado a maestras en el mes; los fijos automáticos cuentan desde que se registran. Detalle de ingresos en <a href={`/admin/finanzas/ingresos?mes=${month}`}>Ingresos</a>.</p>
          </section>
        </>
      ) : null}

      <section className="panel">
        <h2>Gastos fijos de {monthName(month, short)}</h2>
        {!filtered && recurring.length ? (
          <>
            <div className="mini-stats">
              <div><span className="tag">Esperado</span><strong>{money(fixed.expectedCents)}</strong></div>
              <div><span className="tag">Pagado</span><strong>{money(fixed.settledCents)}</strong></div>
              <div><span className="tag">Por pagar</span><strong className={fixed.pendingCents ? "warn-text" : ""}>{money(fixed.pendingCents)}</strong></div>
            </div>
            <div className="meter" role="progressbar" aria-label="Gastos fijos pagados" aria-valuenow={paidShare} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${paidShare}%` }} /></div>
            {fixed.withoutAmount ? <p className="muted hint">{plural(fixed.withoutAmount, "gasto fijo sin monto de referencia", "gastos fijos sin monto de referencia")}: no suma al esperado hasta registrar su primer pago.</p> : null}
          </>
        ) : null}
        {recurring.length === 0 ? <p className="muted">Sin gastos fijos. Regístralos con "Registrar gasto" → Fijo.</p> : (
          <ul className="checklist">
            {recurring.map((r) => {
              const hint = r.expectedCents ?? r.lastCents;
              const paid = r.settledCents > 0;
              return (
                <li key={r.id} className={paid ? "is-paid" : ""}>
                  <span className="check" aria-hidden>{paid ? <Check /> : null}</span>
                  <span className="grow">
                    <strong>{r.name}</strong>{isAuto(r) ? <span className="chip auto">Automático</span> : r.autoFrom ? <span className="chip auto">Automático desde {monthName(r.autoFrom, short)}</span> : null}
                    <span className="muted block">
                      {!r.due && !r.paidCents ? `${EVERY[r.everyMonths] ?? `Cada ${r.everyMonths} meses`} · toca en ${monthName(nextDue(month, r), short)}`
                        : [
                          hint ? `Esperado ${money(hint)}` : "Sin monto de referencia",
                          paid ? `pagado ${money(r.settledCents)}${r.paidOn ? ` el ${dayLabel(r.paidOn)}` : ""}` : r.unconfirmedId ? `registrado ${money(r.paidCents)}, falta confirmar el pago` : r.paidCents ? "" : isAuto(r) ? "anulado este mes" : "sin pagar",
                          r.dueDay && !paid ? `vence el día ${r.dueDay}` : "",
                          r.everyMonths > 1 && paid ? `cubre ${r.everyMonths} meses` : "",
                          (isAuto(r) || r.autoFrom) && r.paidFrom ? `sale de ${r.paidFrom}` : "",
                        ].filter(Boolean).join(" · ")}
                      {r.category !== fixedCategory ? ` · ${r.category}` : ""}
                    </span>
                  </span>
                  <button type="button" className="link small recurring-adjust-btn" onClick={() => setModal({ kind: "adjust", item: r })}>Ajustar</button>
                  {r.unconfirmedId ? <button type="button" className="small primary expense-confirm-btn" onClick={() => setModal({ kind: "confirm", item: r, row: data.entries.find((e) => e.id === r.unconfirmedId) ?? null })}>Ya se pagó</button> : null}
                  {!isAuto(r) ? <button className={r.paidCents || !r.due ? "small ghost" : "small primary"} onClick={() => setModal({ kind: "expense", item: r })}>{r.paidCents ? "Agregar otro" : "Registrar pago"}</button> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {byCategory.length && !filtered ? (
        <section className="panel chart-panel">
          <h2>Gastos variables por categoría</h2>
          <HBars rows={byCategory} valueLabel={money} />
        </section>
      ) : null}

      <section className="panel">
        <h2>Movimientos de {monthName(month, short)}</h2>
        <div className="filters row expense-filters">
          <SearchField className="expense-search" placeholder="Buscar concepto, cuenta o nota…" label="Buscar gasto" value={q} onChange={setQ} />
          <select aria-label="Categoría" className="narrow" value={filter.categoryId} onChange={(e) => setFilter({ ...filter, categoryId: e.target.value })}>
            <option value="">Todas las categorías</option>
            {data.catalog.categories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <select aria-label="Salió de" className="narrow" value={filter.accountId} onChange={(e) => setFilter({ ...filter, accountId: e.target.value })}>
            <option value="">Todas las cuentas</option>
            {data.catalog.accounts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {filtered ? <span className="muted">{live.length} {live.length === 1 ? "gasto" : "gastos"} · {money(shownTotal)} <button className="link" onClick={() => { setFilter({ categoryId: "", accountId: "" }); setQ(""); }}>Quitar filtros</button></span> : null}
        </div>
        {live.length === 0 ? <p className="muted">{filtered ? "Ningún gasto con estos filtros este mes." : "Sin gastos registrados."}</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Día</th><th>Concepto</th><th>Tipo</th><th className="num">Monto</th><th className="num" title="IVA de la factura del gasto, se acredita en Facturas">IVA factura</th><th>Salió de</th><th /></tr></thead>
              <tbody>
                {live.map((r) => (
                  <tr key={r.id}>
                    <td>{r.spentOn ? dayLabel(r.spentOn) : r.kind === "fixed" ? "Sin confirmar" : "—"}</td><td>{r.concept}{r.note ? <span className="muted block">{r.note}</span> : null}</td>
                    <td>{r.kind === "fixed" ? "Fijo" : "Variable"}<span className="muted block">{r.category}</span></td><td className="num">{money(r.amountCents)}</td>
                    <td className="num"><button type="button" className="link" onClick={() => setVatFor(r)}>{r.vatCents != null ? money(r.vatCents) : "+ factura"}</button></td>
                    <td>{r.paidFrom}</td>
                    <td>
                      <div className="expense-actions">
                        <button type="button" className="ghost small expense-edit-btn" aria-label={`Editar gasto ${r.concept}`} onClick={() => setModal({ kind: "edit", row: r })}>Editar</button>
                        <VoidButton ariaLabel={`Anular gasto ${r.concept}`} onConfirm={() => voidRow(`/admin/finance/expenses/${r.id}`, "Gasto anulado", reload)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {voided.length ? (
          <details className="more">
            <summary>Gastos anulados ({voided.length})</summary>
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Día</th><th>Concepto</th><th>Tipo</th><th className="num">Monto</th><th>Salió de</th></tr></thead>
                <tbody>
                  {voided.map((r) => (
                    <tr key={r.id} className="voided">
                      <td>{r.spentOn ? dayLabel(r.spentOn) : r.kind === "fixed" ? "Sin confirmar" : "—"}</td>
                      <td>{r.concept}{r.note ? <span className="muted block">{r.note}</span> : null}</td>
                      <td>{r.kind === "fixed" ? "Fijo" : "Variable"}<span className="muted block">{r.category}</span></td>
                      <td className="num">{money(r.amountCents)}</td>
                      <td>{r.paidFrom}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ) : null}
      </section>

      {modal?.kind === "expense" ? <ExpenseForm month={month} item={modal.item} data={data} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
      {modal?.kind === "confirm" ? <ConfirmExpensePaid month={month} item={modal.item} row={modal.row} accounts={accounts} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
      {modal?.kind === "edit" ? <EditExpense row={modal.row} categories={categories} accounts={accounts} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
      {vatFor ? <ExpenseVat row={vatFor} onClose={() => setVatFor(null)} onSaved={() => { setVatFor(null); reload(); }} /> : null}
      {modal?.kind === "adjust" ? <RecurringAdjust item={modal.item} categories={categories} accounts={accounts} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} /> : null}
    </>
  );
}

// The one form for every expense. "De una sola vez" is a purchase with its
// category and concept; "Fijo (cada mes)" pays a month of a fixed cost already
// on the list, or creates a new one with this as its first payment.
const NEW_FIXED = "new";
function ExpenseForm({ month, item, data, onClose, onSaved }: { month: string; item?: Recurring; data: ExpensesData; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const fixedCategory = data.defaultCategory;
  const categories = data.catalog.categories.map((x) => x.name);
  const accounts = data.catalog.accounts.map((x) => x.name);
  const fixedList = data.recurring.filter((r) => r.active);
  const hintOf = (r?: Recurring) => (r && !r.paidCents ? r.expectedCents ?? r.lastCents : null);
  const accountOf = (r?: Recurring) => r?.paidFrom || accounts[0] || "";
  const [f, setF] = useState({
    fixed: !!item, recurringId: item?.id ?? (fixedList.length ? fixedList[0].id : NEW_FIXED), name: "", auto: false,
    category: item ? item.category : "", concept: "", amount: hintOf(item) ? String(hintOf(item)! / 100) : "",
    spentOn: defaultDay(month), paidFrom: accountOf(item), note: "", invoiced: false, vat: "",
  });
  const isNew = f.fixed && f.recurringId === NEW_FIXED;
  const chosen = f.fixed && !isNew ? fixedList.find((r) => r.id === f.recurringId) : undefined;
  const pickFixed = (id: string) => {
    const r = fixedList.find((x) => x.id === id);
    setF({ ...f, recurringId: id, category: r ? r.category : fixedCategory, paidFrom: r ? accountOf(r) : f.paidFrom, amount: hintOf(r) ? String(hintOf(r)! / 100) : f.amount });
  };
  const setKind = (fixed: boolean) => setF({ ...f, fixed, category: fixed ? (chosen?.category ?? fixedCategory) : f.category === fixedCategory ? "" : f.category });
  const vatCents = f.invoiced ? (f.vat.trim() ? pesos(f.vat) : vatInside(pesos(f.amount))) : null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const base = { period: month, spentOn: f.spentOn, amountCents: pesos(f.amount), paidFrom: f.paidFrom, category: f.category, note: f.note || null, vatCents };
    const body = !f.fixed ? { ...base, concept: f.concept } : isNew ? { ...base, recurring: { name: f.name, auto: f.auto } } : { ...base, recurringId: f.recurringId };
    act(() => api("/admin/finance/expenses", { method: "POST", body }), isNew ? "Gasto fijo agregado y pagado" : "Gasto registrado", onSaved);
  };
  return (
    <Modal title={item ? `Pagar ${item.name}` : "Registrar gasto"} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        {!item ? (
          <div className="seg kind" role="radiogroup" aria-label="Tipo de gasto">
            <button type="button" role="radio" aria-checked={!f.fixed} className={!f.fixed ? "on" : ""} onClick={() => setKind(false)}>De una sola vez</button>
            <button type="button" role="radio" aria-checked={f.fixed} className={f.fixed ? "on" : ""} onClick={() => setKind(true)}>Fijo (cada mes)</button>
          </div>
        ) : null}
        {f.fixed && !item ? (
          <label><span className="tag">Gasto fijo</span>
            <select value={f.recurringId} onChange={(e) => pickFixed(e.target.value)}>
              {fixedList.map((r) => <option key={r.id} value={r.id}>{r.name}{r.paidCents ? " (ya pagado este mes)" : ""}</option>)}
              <option value={NEW_FIXED}>+ Nuevo gasto fijo…</option>
            </select>
          </label>
        ) : null}
        {isNew ? <label><span className="tag">Nombre del gasto fijo</span><input required autoFocus maxLength={60} placeholder="Ej. Internet, agua, software" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label> : null}
        {!f.fixed ? <label><span className="tag">Concepto</span><input required autoFocus maxLength={80} placeholder="Ej. Toallas, pintura, calcetas" value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label> : null}
        <CatalogSelect key={`${f.fixed}-${f.recurringId}`} label="Categoría" noun="categoría" options={categories} value={f.category} onChange={(v) => setF({ ...f, category: v })} />
        <div className="form-row">
          <label><span className="tag">Monto</span><input required inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Día</span><input type="date" value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></label>
        </div>
        <CatalogSelect label="Salió de la cuenta de" noun="cuenta" options={accounts} value={f.paidFrom} onChange={(v) => setF({ ...f, paidFrom: v })} hint="SLOU, o el nombre de quien lo pagó de su bolsa." />
        {isNew ? <label className="check"><input type="checkbox" checked={f.auto} onChange={(e) => setF({ ...f, auto: e.target.checked })} /><span>Siempre es el mismo monto: registrarlo solo cada mes</span></label> : null}
        {isNew ? <p className="muted hint">{f.auto ? "Desde el próximo mes se registra solo; si un mes no se pagó, anúlalo en Movimientos." : "Cada mes aparecerá en la lista como pendiente hasta que registres su pago."}</p> : null}
        <label className="check"><input type="checkbox" checked={f.invoiced} onChange={(e) => setF({ ...f, invoiced: e.target.checked })} /><span>Tengo la factura de este gasto (su IVA se resta del IVA por pagar)</span></label>
        {f.invoiced ? <label><span className="tag">IVA de la factura</span><input inputMode="decimal" placeholder={vatInside(pesos(f.amount)) ? `${money(vatInside(pesos(f.amount)))} si el monto trae 16\u00a0%` : "$"} value={f.vat} onChange={(e) => setF({ ...f, vat: e.target.value })} /></label> : null}
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button type="submit" className="primary">Guardar gasto</button>
      </form>
    </Modal>
  );
}

// Confirm payment of an automatically booked fixed cost, choosing which account
// the money came from, the payment date, and adjusting the real amount if needed.
function ConfirmExpensePaid({ month, item, row, accounts, onClose, onSaved }: {
  month: string; item: Recurring; row: ExpenseRow | null; accounts: string[]; onClose: () => void; onSaved: () => void;
}) {
  const act = useAction();
  const initialCents = row?.amountCents ?? item.paidCents ?? item.expectedCents ?? 0;
  const initialNote = row?.note && row.note !== "Automático" ? row.note : "";
  const [f, setF] = useState({
    amount: initialCents ? (initialCents / 100).toFixed(2) : "",
    date: defaultDay(month),
    paidFrom: row?.paidFrom || item.paidFrom || accounts[0] || "",
    note: initialNote,
  });
  const [saving, setSaving] = useState(false);
  const amountCents = pesos(f.amount);
  const canSave = !saving && !!item.unconfirmedId && !!f.date && !!f.paidFrom.trim() && Number.isFinite(amountCents) && amountCents > 0;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || !item.unconfirmedId) return;
    setSaving(true);
    const body = {
      date: f.date,
      paidFrom: f.paidFrom.trim(),
      amountCents,
      ...(f.note.trim() !== initialNote ? { note: f.note.trim() } : {}),
    };
    const ok = await act(() => api(`/admin/finance/expenses/${item.unconfirmedId}/paid`, { method: "POST", body }), "Pago confirmado");
    if (ok) onSaved();
    else setSaving(false);
  };
  return (
    <Modal title={`Confirmar pago de ${item.name}`} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <div className="form-row">
          <label><span className="tag">Monto pagado</span><input required autoFocus inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Día del pago</span><input required type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        </div>
        <CatalogSelect label="Salió de la cuenta de" noun="cuenta" options={accounts} value={f.paidFrom} onChange={(v) => setF({ ...f, paidFrom: v })} hint="SLOU, o el nombre de quien lo pagó de su bolsa." />
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <button type="submit" className="primary" disabled={!canSave}>{saving ? "Guardando…" : "Confirmar pago"}</button>
      </form>
    </Modal>
  );
}

// Edit any recorded expense (fixed or variable): voids the original and inserts
// a corrected row atomically so history stays intact while updating every view.
function EditExpense({ row, categories, accounts, onClose, onSaved }: {
  row: ExpenseRow; categories: string[]; accounts: string[]; onClose: () => void; onSaved: () => void;
}) {
  const act = useAction();
  const cleanNote = (row.note ?? "").replace(/(?:(?:^| · )Corrige [\w-]{8})+$/, "").replace(/^Automático$/, "");
  const [f, setF] = useState({
    concept: row.concept,
    category: row.category,
    amount: (row.amountCents / 100).toFixed(2),
    spentOn: row.spentOn ?? "",
    paidFrom: row.paidFrom,
    invoiced: row.vatCents != null,
    vat: row.vatCents != null ? (row.vatCents / 100).toFixed(2) : "",
    note: cleanNote,
  });
  const [saving, setSaving] = useState(false);
  const amountCents = pesos(f.amount);
  const vatCents = f.invoiced ? (f.vat.trim() ? pesos(f.vat) : vatInside(amountCents)) : null;
  const changed = f.concept.trim() !== row.concept
    || f.category.trim() !== row.category
    || amountCents !== row.amountCents
    || (f.spentOn || null) !== (row.spentOn || null)
    || f.paidFrom.trim() !== row.paidFrom
    || vatCents !== row.vatCents
    || f.note.trim() !== cleanNote;
  const validVat = vatCents === null || (Number.isFinite(vatCents) && vatCents >= 0);
  const canSave = !saving && changed && !!f.concept.trim() && !!f.category.trim() && !!f.paidFrom.trim() && Number.isFinite(amountCents) && amountCents > 0 && validVat;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    const ok = await act(() => api("/admin/finance/correct", {
      method: "POST",
      body: {
        table: "expenses",
        id: row.id,
        concept: f.concept.trim(),
        category: f.category.trim(),
        amountCents,
        date: f.spentOn || null,
        paidFrom: f.paidFrom.trim(),
        vatCents,
        note: f.note.trim(),
      },
    }), "Gasto actualizado");
    if (ok) onSaved();
    else setSaving(false);
  };
  return (
    <Modal title={`Editar ${row.concept}`} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <label><span className="tag">Concepto</span><input required autoFocus maxLength={80} value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label>
        <CatalogSelect label="Categoría" noun="categoría" options={categories} value={f.category} onChange={(v) => setF({ ...f, category: v })} />
        <div className="form-row">
          <label><span className="tag">Monto</span><input required inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Día</span><input type="date" value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></label>
        </div>
        <CatalogSelect label="Salió de la cuenta de" noun="cuenta" options={accounts} value={f.paidFrom} onChange={(v) => setF({ ...f, paidFrom: v })} hint="SLOU, o el nombre de quien lo pagó de su bolsa." />
        <label className="check"><input type="checkbox" checked={f.invoiced} onChange={(e) => setF({ ...f, invoiced: e.target.checked })} /><span>Tengo la factura de este gasto (su IVA se resta del IVA por pagar)</span></label>
        {f.invoiced ? <label><span className="tag">IVA de la factura</span><input inputMode="decimal" placeholder={vatInside(amountCents) ? `${money(vatInside(amountCents))} si el monto trae 16\u00a0%` : "$"} value={f.vat} onChange={(e) => setF({ ...f, vat: e.target.value })} /></label> : null}
        <label><span className="tag">Nota <span className="muted">(opcional)</span></span><input maxLength={160} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        <p className="muted small">Se actualiza en Gastos, Resumen y Flujo de caja. El registro anterior queda en Gastos anulados.</p>
        <button type="submit" className="primary" disabled={!canSave}>{saving ? "Guardando…" : "Guardar cambios"}</button>
      </form>
    </Modal>
  );
}

// The 16 % VAT already inside an amount that includes it.
const vatInside = (cents: number) => (Number.isFinite(cents) && cents > 0 ? Math.round((cents * 16) / 116) : 0);

function ExpenseVat({ row, onClose, onSaved }: { row: ExpenseRow; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [vat, setVat] = useState(row.vatCents != null ? String(row.vatCents / 100) : String(vatInside(row.amountCents) / 100));
  const save = (vatCents: number | null) => act(() => api(`/admin/finance/expenses/${row.id}/vat`, { method: "POST", body: { vatCents } }), vatCents == null ? "Factura quitada" : "IVA guardado", onSaved);
  return (
    <Modal title={`Factura de ${row.concept}`} onClose={onClose}>
      <form className="product-form" onSubmit={(e) => { e.preventDefault(); save(pesos(vat)); }}>
        <p className="muted hint">Escribe el IVA que dice la factura del gasto. Se resta del IVA por pagar del mes en que lo pagaste.</p>
        <label><span className="tag">IVA de la factura</span><input required autoFocus inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} /></label>
        <button type="submit" className="primary">Guardar</button>
        {row.vatCents != null ? <button type="button" className="link" onClick={() => save(null)}>No tiene factura</button> : null}
      </form>
    </Modal>
  );
}

// Amount, default account, and "automatic" switch of a fixed cost. A new
// amount applies from the next month booked; changing the account updates
// future automatic bookings and any unconfirmed draft for the current month.
function RecurringAdjust({ item, categories, accounts, onClose, onSaved }: { item: Recurring; categories: string[]; accounts: string[]; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({
    amount: item.expectedCents != null ? String(item.expectedCents / 100) : "",
    auto: !!item.autoFrom,
    every: item.everyMonths,
    dueDay: item.dueDay ? String(item.dueDay) : "",
    category: item.category,
    paidFrom: item.paidFrom || accounts[0] || "",
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api(`/admin/finance/recurring/${item.id}`, {
      method: "PATCH",
      body: {
        expectedCents: centsOrNull(f.amount),
        auto: f.auto,
        dueDay: f.dueDay ? Number(f.dueDay) : null,
        ...(f.every !== item.everyMonths ? { everyMonths: f.every } : {}),
        ...(f.category !== item.category ? { category: f.category } : {}),
        ...(f.paidFrom.trim() !== item.paidFrom ? { paidFrom: f.paidFrom.trim() } : {}),
      },
    }), "Gasto fijo actualizado", onSaved);
  };
  return (
    <Modal title={item.name} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <div className="form-row">
          <label><span className="tag">Monto</span><input inputMode="decimal" placeholder="$" required={f.auto} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Se paga a más tardar el día <span className="muted">(opcional)</span></span><input type="number" inputMode="numeric" min={1} max={31} placeholder="Ej. 10" value={f.dueDay} onChange={(e) => setF({ ...f, dueDay: e.target.value })} /></label>
        </div>
        <CatalogSelect label="Sale de la cuenta de" noun="cuenta" options={accounts} value={f.paidFrom} onChange={(v) => setF({ ...f, paidFrom: v })} hint="Se usa en los pagos automáticos nuevos y en los pendientes sin confirmar." />
        <CatalogSelect label="Categoría" noun="categoría" options={categories} value={f.category} onChange={(v) => setF({ ...f, category: v })} hint="Aplica a los meses que se registren desde ahora." />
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

// ---------- the records behind one line of the month ----------
type LineDetail = { kind: "platform" | "other" | "sale" | "payroll" | "fixed" | "general"; key: string; title: string };
type DetailRecord = { id: string; table: "income" | "expenses" | "payments" | null; date: string | null; label: string; note: string | null; cents: number; editable: boolean; concept?: string; category?: string; paidFrom?: string };
type DetailData = { records: DetailRecord[]; totalCents: number; link: { href: string; label: string } | null; accounts?: string[] };
const KIND_HINT: Record<LineDetail["kind"], string> = {
  platform: "Lo registrado de esta plataforma en el mes. Si la línea sale de check-ins o de facturas, aquí no hay ingreso registrado todavía.",
  other: "Ingresos registrados de este origen en el mes.",
  sale: "Ventas del Front Desk de esta categoría. Se corrigen anulando la venta en Tickets del día.",
  payroll: "Pagos a esta maestra en la semana.",
  fixed: "Gasto fijo del mes.",
  general: "Gasto registrado en el mes.",
};
function LineDetailModal({ month, detail, onClose, onChanged }: { month: string; detail: LineDetail; onClose: () => void; onChanged: (next?: LineDetail) => void }) {
  const { data, error, reload } = useLoad<DetailData>(`/admin/finance/detail?month=${month}&kind=${detail.kind}&key=${encodeURIComponent(detail.key)}`);
  const [editing, setEditing] = useState<string | null>(null);
  const act = useAction();
  return (
    <Modal title={detail.title} onClose={onClose}>
      <div className="line-detail">
        <p className="muted small">{KIND_HINT[detail.kind]}</p>
        {error ? <p className="error">{error}</p> : !data ? <Loading /> : !data.records.length ? <Empty title="Sin registros">Esta cifra no sale de un registro capturado (por ejemplo, check-ins o facturas por cobrar).</Empty> : (
          <ul className="detail-records">
            {data.records.map((r) => (
              <li key={r.id}>
                {editing === r.id ? (
                  <CorrectForm record={r} accounts={data.accounts} onCancel={() => setEditing(null)} onSave={(body) => act(async () => {
                    const { id } = await api<{ id: string }>("/admin/finance/correct", { method: "POST", body: { table: r.table, id: r.id, ...body } });
                    const title = body.concept?.trim() || detail.title;
                    // A general expense is keyed by its record ID, and fixed expenses by concept.
                    const key = detail.kind === "general" ? id : detail.kind === "fixed" ? title : detail.key;
                    setEditing(null);
                    if (key === detail.key) {
                      reload();
                      onChanged();
                    } else {
                      onChanged({ ...detail, key, title });
                    }
                  }, "Corregido: el registro anterior quedó anulado")} />
                ) : (
                  <>
                    <div className="detail-main">
                      <strong>{r.label}</strong>
                      <span className="muted small block">{r.date ? dayShort(r.date) : "Sin fecha"}{r.note ? ` · ${r.note}` : ""}</span>
                    </div>
                    <strong className="num">{money(r.cents)}</strong>
                    {r.editable ? <button type="button" className="ghost small" onClick={() => setEditing(r.id)}>Corregir</button> : null}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {detail.kind === "platform" && detail.key === "Fitune" ? <FituneFees month={month} onChanged={onChanged} /> : null}
        {data ? <div className="detail-foot"><span>Total <strong>{money(data.totalCents)}</strong></span>{data.link ? <a href={data.link.href} className="ghost small">{data.link.label}<ChevronRight aria-hidden /></a> : null}</div> : null}
      </div>
    </Modal>
  );
}
function CorrectForm({ record, accounts, onCancel, onSave }: { record: DetailRecord; accounts?: string[]; onCancel: () => void; onSave: (body: { amountCents: number; date: string | null; concept?: string; paidFrom?: string; note: string | null }) => void }) {
  const isExpense = record.table === "expenses";
  const accountOptions = accounts?.length ? [...new Set([...accounts, ...(record.paidFrom ? [record.paidFrom] : [])])] : [];
  const [f, setF] = useState({
    amount: (record.cents / 100).toFixed(2),
    date: record.date ?? "",
    concept: isExpense ? (record.concept ?? record.label.split(" · ")[0]) : "",
    paidFrom: isExpense ? (record.paidFrom ?? accountOptions[0] ?? "") : "",
    note: "",
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      amountCents: pesos(f.amount),
      date: f.date || null,
      ...(isExpense ? { concept: f.concept, ...(f.paidFrom.trim() ? { paidFrom: f.paidFrom.trim() } : {}) } : {}),
      note: f.note.trim() || record.note,
    });
  };
  return (
    <form className="correct-form" onSubmit={submit}>
      {isExpense ? <label>Concepto<input required maxLength={80} value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label> : null}
      <div className="correct-row">
        <label>Monto<input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label>Fecha<input type="date" required={record.table === "payments"} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
      </div>
      {isExpense && accountOptions.length ? (
        <CatalogSelect label="Salió de la cuenta de" noun="cuenta" options={accountOptions} value={f.paidFrom} onChange={(v) => setF({ ...f, paidFrom: v })} />
      ) : null}
      <label>Motivo de la corrección<input maxLength={120} placeholder="Opcional" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <p className="muted small">El registro original queda anulado y se guarda uno nuevo con la corrección, para no perder el historial.</p>
      <div className="head-actions"><button type="submit" className="primary small">Guardar corrección</button><button type="button" className="link small" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}
