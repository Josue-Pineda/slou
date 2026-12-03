import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorText, mxn } from "./api";
import { plural } from "./time";
import { Loading, Modal } from "./ui";
import type { PayrollEdit, PayrollRateOverride, PayrollTeacherQuote } from "../worker/payroll-projection";

const endpoint = "/admin/finance/payroll";
export type ScenarioSummary = { id: string; name: string; date: string; view: "week" | "month"; version: number; updatedAt: string };
export type PayrollScenario = ScenarioSummary & {
  edits: Record<string, PayrollEdit[]>;
  rates?: PayrollRateOverride[];
  defaultPeople?: number;
};
type ScenarioDraft = Pick<PayrollScenario, "date" | "view" | "edits" | "rates" | "defaultPeople">;
type Cost = { weekCents: number; monthCents: number };
type TeacherCost = Omit<PayrollTeacherQuote, "inMonth">;
type ComparisonItem = { id: string; name: string; version: number; totals: Cost; skipped: number; teachers: TeacherCost[] };
type ScenarioQuote = Omit<ComparisonItem, "teachers"> & { teachers: PayrollTeacherQuote[] };
type QuotedWeek = { start: string; baseline: Cost; scenarios: ScenarioQuote[] };
const costPeriods = [{ key: "weekCents", label: "Semana" }, { key: "monthCents", label: "Mes" }] as const;
const zeroCost: Cost = { weekCents: 0, monthCents: 0 };

function summarizeScenario(scenario: ScenarioQuote, start: string, weeks: QuotedWeek[]): ComparisonItem {
  const teachers = new Map<string, TeacherCost>();
  let monthCents = 0, skipped = 0;
  for (const week of weeks) {
    const quote = week.scenarios.find((row) => row.id === scenario.id);
    if (!quote) continue;
    monthCents += quote.totals.monthCents;
    skipped += quote.skipped;
    for (const teacher of quote.teachers) {
      if (week.start !== start && !teacher.inMonth) continue;
      const current = teachers.get(teacher.id) ?? { id: teacher.id, name: teacher.name, ...zeroCost };
      if (week.start === start) current.weekCents = teacher.weekCents;
      current.monthCents += teacher.monthCents;
      teachers.set(teacher.id, current);
    }
  }
  return { ...scenario, totals: { weekCents: scenario.totals.weekCents, monthCents }, skipped, teachers: [...teachers.values()] };
}

export function SavePayrollScenario({ scenario, draft, onSaved, onClose }: {
  scenario: ScenarioSummary | null; draft: ScenarioDraft; onSaved: (saved: ScenarioSummary) => void; onClose: () => void;
}) {
  const [name, setName] = useState(scenario?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    const asCopy = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "copy";
    setBusy(true);
    setError(null);
    try {
      const saved = await api<ScenarioSummary>(endpoint, {
        method: "POST", body: { ...draft, name, ...(scenario && !asCopy ? { id: scenario.id, version: scenario.version } : {}) },
      });
      if (mounted.current) onSaved(saved);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return <Modal title="Guardar escenario" onClose={onClose}>
    <form className="projection-form" onSubmit={submit}>
      <label><span className="tag">Nombre del escenario</span>
        <input type="text" required maxLength={80} value={name} placeholder="Ej. Horario con cobertura" onChange={(event) => setName(event.target.value)} autoFocus />
      </label>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="projection-actions">
        <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? "Guardando…" : "Guardar"}</button>
        {scenario ? <button type="submit" className="secondary" value="copy" disabled={busy || !name.trim() || name.trim() === scenario.name}>Guardar como copia</button> : null}
      </div>
    </form>
  </Modal>;
}

export function PayrollScenarioLibrary({ currentId, onOpen, onNew, onCompare, onClose }: {
  currentId?: string; onOpen: (scenario: PayrollScenario) => void; onNew: () => void; onCompare: () => void; onClose: () => void;
}) {
  const [scenarios, setScenarios] = useState<ScenarioSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    setScenarios(null);
    setError(null);
    api<{ scenarios: ScenarioSummary[] }>(`${endpoint}?scenarios=`)
      .then((data) => { if (mounted.current) setScenarios(data.scenarios); })
      .catch((e) => { if (mounted.current) setError(errorText(e)); });
    return () => { mounted.current = false; };
  }, [reload]);

  async function open(id: string) {
    if (busy) return;
    setBusy(id);
    setError(null);
    try {
      const saved = await api<PayrollScenario>(`${endpoint}?scenarios=${encodeURIComponent(id)}`);
      if (mounted.current) onOpen(saved);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  return <Modal title="Escenarios guardados" onClose={onClose}>
    <div className="projection-actions">
      <button type="button" className="secondary" disabled={!!busy} onClick={onNew}>Nuevo escenario</button>
      {scenarios?.length ? <button type="button" className="primary" disabled={!!busy} onClick={onCompare}>Comparar escenarios</button> : null}
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}
    {scenarios === null ? error ? <button type="button" className="secondary" onClick={() => setReload((n) => n + 1)}>Reintentar</button> : <Loading /> : null}
    {scenarios?.length === 0 ? <p className="muted">Todavía no tienes escenarios guardados.</p> : null}
    {scenarios?.length ? <ul className="projection-scenario-list">{scenarios.map((scenario) => (
      <li className="projection-scenario" key={scenario.id}>
        <div><strong>{scenario.name}</strong>{currentId === scenario.id ? <span className="tag">Abierto</span> : null}</div>
        <button type="button" className="secondary" disabled={!!busy} aria-label={`Abrir ${scenario.name}`} onClick={() => void open(scenario.id)}>
          {busy === scenario.id ? "Abriendo…" : "Abrir"}
        </button>
      </li>
    ))}</ul> : null}
  </Modal>;
}

export function ComparePayrollScenarios({ month, start, weeks, weekLabel, monthLabel, defaultPeople, currentId, onClose }: {
  month: string; start: string; weeks: string[]; weekLabel: string; monthLabel: string; defaultPeople: number; currentId?: string; onClose: () => void;
}) {
  const [data, setData] = useState<QuotedWeek[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [selection, setSelection] = useState({ base: currentId ?? "", other: "" });
  useEffect(() => {
    let current = true;
    setData(null);
    setError(null);
    Promise.all(weeks.map((week) => {
      const params = new URLSearchParams({ projection: month, week, compare: "1", defaultPeople: String(defaultPeople) });
      return api<QuotedWeek>(`${endpoint}?${params}`);
    })).then((result) => {
      if (!current) return;
      // Every week must quote the same saved revisions before combining the month.
      const revisions = (week: QuotedWeek) => week.scenarios.map(({ id, version }) => `${id}:${version}`).sort().join(",");
      if (result.some((week) => revisions(week) !== revisions(result[0]))) {
        setError("Los escenarios cambiaron durante la comparación. Vuelve a calcularla.");
      } else setData(result);
    }).catch((e) => { if (current) setError(errorText(e)); });
    return () => { current = false; };
  }, [month, weeks, defaultPeople, reload]);

  const week = data?.find((entry) => entry.start === start);
  const baseline = { weekCents: week?.baseline.weekCents ?? 0, monthCents: data?.reduce((sum, entry) => sum + entry.baseline.monthCents, 0) ?? 0 };
  const scenarios = data && week ? week.scenarios.map((scenario) => summarizeScenario(scenario, start, data)) : [];
  const base = scenarios.find((row) => row.id === selection.base) ?? scenarios[0];
  const other = scenarios.find((row) => row.id === selection.other && row.id !== base?.id) ?? scenarios.find((row) => row.id !== base?.id);
  return <Modal title="Comparar escenarios" onClose={onClose}>
    <p className="muted">Semana del {weekLabel} · {monthLabel}. Cada escenario usa sus cambios de horario, tarifas y asistencia simulada.</p>
    {error ? <>
      <p className="error" role="alert">{error}</p>
      <button type="button" className="secondary" onClick={() => setReload((n) => n + 1)}>Reintentar</button>
    </> : data === null ? <Loading /> : <>
      {base && other ? <div className="projection-actions">
        <button type="button" className="link" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Comparar dos escenarios" : "Ver todos los escenarios"}
        </button>
      </div> : <p className="muted">Guarda dos escenarios para compararlos entre sí.</p>}
      {base && other && !showAll ? <>
        <div className="projection-pair-selects">
          <div>
            <label className="tag" htmlFor="projection-compare-base">Escenario base</label>
            <select id="projection-compare-base" value={base.id} onChange={(event) => setSelection({ base: event.target.value, other: other.id })}>
              {scenarios.map((row) => <option key={row.id} value={row.id} disabled={row.id === other.id}>{row.name}</option>)}
            </select>
          </div>
          <div>
            <label className="tag" htmlFor="projection-compare-other">Escenario comparado</label>
            <select id="projection-compare-other" value={other.id} onChange={(event) => setSelection({ base: base.id, other: event.target.value })}>
              {scenarios.map((row) => <option key={row.id} value={row.id} disabled={row.id === base.id}>{row.name}</option>)}
            </select>
          </div>
        </div>
        <div className="projection-actions">
          <button type="button" className="secondary" onClick={() => setSelection({ base: other.id, other: base.id })}>Intercambiar escenarios</button>
        </div>
        <ScenarioPair base={base} other={other} />
        <TeacherBreakdown base={base.teachers} other={other.teachers} />
      </> : <ul className="projection-scenario-list">
        <ComparisonRow name="Horario actual" cost={baseline} />
        {scenarios.map((scenario) => <ComparisonRow key={scenario.id} name={scenario.name} cost={scenario.totals} baseline={baseline} skipped={scenario.skipped} />)}
      </ul>}
    </>}
  </Modal>;
}

function ScenarioPair({ base, other }: { base: ComparisonItem; other: ComparisonItem }) {
  return <div className="projection-pair-result" aria-live="polite">
    <table className="projection-pair-table" aria-label="Totales de los dos escenarios">
      <thead><tr>
        {[base, other].map((scenario) => <th key={scenario.id} scope="col">
          {scenario.name}
          {scenario.skipped ? <span className="tag">{plural(scenario.skipped, "cambio ya no aplica", "cambios ya no aplican")}</span> : null}
        </th>)}
      </tr></thead>
      {costPeriods.map(({ key, label }) => {
        const difference = other.totals[key] - base.totals[key];
        return <tbody key={key}>
          <tr className="projection-pair-period"><th scope="rowgroup" colSpan={2}>{label}</th></tr>
          <tr className="projection-pair-cost"><td>{mxn(base.totals[key])}</td><td>{mxn(other.totals[key])}</td></tr>
          <tr><td className="projection-pair-difference" colSpan={2}>
            {difference === 0 ? "Mismo costo" : <><strong>{mxn(Math.abs(difference))} {difference > 0 ? "más" : "menos"}</strong> con el escenario comparado</>}
          </td></tr>
        </tbody>;
      })}
    </table>
  </div>;
}

function TeacherBreakdown({ base, other }: { base: TeacherCost[]; other: TeacherCost[] }) {
  const people = new Map([...base, ...other].map(({ id, name }) => [id, name]));
  const baseCosts = new Map(base.map((teacher) => [teacher.id, teacher]));
  const otherCosts = new Map(other.map((teacher) => [teacher.id, teacher]));
  const rows = Array.from(people, ([id, name]) => {
    const base = baseCosts.get(id) ?? zeroCost, other = otherCosts.get(id) ?? zeroCost;
    return { id, name, base, other, weekChange: Math.abs(other.weekCents - base.weekCents), monthChange: Math.abs(other.monthCents - base.monthCents) };
  }).sort((a, b) => b.monthChange - a.monthChange || b.weekChange - a.weekChange || a.name.localeCompare(b.name, "es"));

  return <section className="projection-breakdown" aria-labelledby="projection-breakdown-title">
    <h2 id="projection-breakdown-title">Desglose por maestra</h2>
    {rows.length ? <div className="projection-pair-result">
      <table className="projection-pair-table projection-teacher-table" aria-labelledby="projection-breakdown-title">
        <thead><tr>
          <th id="projection-teacher-base" scope="col">Base</th>
          <th id="projection-teacher-other" scope="col">Comparado</th>
          <th id="projection-teacher-difference" scope="col">Diferencia</th>
        </tr></thead>
        {rows.map(({ id, name, base, other }) => {
          const headingId = `projection-teacher-${id}`;
          return <tbody key={id}>
            <tr className="projection-teacher-heading"><th id={headingId} scope="rowgroup" colSpan={3}>{name}</th></tr>
            {costPeriods.map(({ key, label }) => <TeacherPeriod key={key} headingId={headingId}
              periodId={`${headingId}-${key}`} label={label} base={base[key]} other={other[key]} />)}
          </tbody>;
        })}
      </table>
    </div> : <p className="muted">No hay maestras en los periodos seleccionados.</p>}
  </section>;
}

function TeacherPeriod({ headingId, periodId, label, base, other }: {
  headingId: string; periodId: string; label: string; base: number; other: number;
}) {
  const headers = `${headingId} ${periodId}`;
  const difference = other - base;
  return <>
    <tr className="projection-teacher-period"><th id={periodId} className="tag" colSpan={3}>{label}</th></tr>
    <tr className="projection-teacher-cost">
      <td headers={`${headers} projection-teacher-base`}>{mxn(base)}</td>
      <td headers={`${headers} projection-teacher-other`}>{mxn(other)}</td>
      <td headers={`${headers} projection-teacher-difference`}>{difference === 0 ? <span className="tag">Igual</span> : <>
        <strong>{mxn(Math.abs(difference))}</strong>
        <span className="tag">{difference > 0 ? "Más" : "Menos"}</span>
      </>}</td>
    </tr>
  </>;
}

function ComparisonRow({ name, cost, baseline, skipped = 0 }: { name: string; cost: Cost; baseline?: Cost; skipped?: number }) {
  const difference = (cents: number) => cents ? `${cents > 0 ? "+" : "−"}${mxn(Math.abs(cents))}` : "Sin diferencia";
  return <li className="projection-compare-row">
    <strong>{name}</strong>
    <dl>
      <div><dt>Semana</dt><dd>{mxn(cost.weekCents)}</dd>
        {baseline ? <dd className="tag">{difference(cost.weekCents - baseline.weekCents)}</dd> : null}</div>
      <div><dt>Mes</dt><dd>{mxn(cost.monthCents)}</dd>
        {baseline ? <dd className="tag">{difference(cost.monthCents - baseline.monthCents)}</dd> : null}</div>
    </dl>
    {skipped ? <p className="muted">{plural(skipped, "cambio ya no aplica", "cambios ya no aplican")}</p> : null}
  </li>;
}
