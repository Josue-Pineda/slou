import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorText, mxn } from "./api";
import { plural } from "./time";
import { Loading, Modal } from "./ui";
import type { PayrollEdit } from "../worker/payroll-projection";

const endpoint = "/admin/finance/payroll";
export type ScenarioSummary = { id: string; name: string; date: string; view: "week" | "month"; version: number; updatedAt: string };
export type PayrollScenario = ScenarioSummary & { edits: Record<string, PayrollEdit[]> };
type ScenarioDraft = Pick<PayrollScenario, "date" | "view" | "edits">;
type Cost = { weekCents: number; monthCents: number };
type ComparisonItem = { id: string; name: string; version: number; totals: Cost; skipped: number };
type QuotedWeek = { start: string; baseline: Cost; scenarios: ComparisonItem[] };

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

export function ComparePayrollScenarios({ month, start, weeks, weekLabel, monthLabel, onClose }: {
  month: string; start: string; weeks: string[]; weekLabel: string; monthLabel: string; onClose: () => void;
}) {
  const [data, setData] = useState<QuotedWeek[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setError(null);
    Promise.all(weeks.map((week) => {
      const params = new URLSearchParams({ projection: month, week, compare: "1" });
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
  }, [month, weeks, reload]);

  const week = data?.find((entry) => entry.start === start);
  const baseline = { weekCents: week?.baseline.weekCents ?? 0, monthCents: data?.reduce((sum, entry) => sum + entry.baseline.monthCents, 0) ?? 0 };
  return <Modal title="Comparar escenarios" onClose={onClose}>
    <p className="muted">Semana del {weekLabel} · {monthLabel}. Los montos se calculan con la agenda y las tarifas vigentes.</p>
    {error ? <>
      <p className="error" role="alert">{error}</p>
      <button type="button" className="secondary" onClick={() => setReload((n) => n + 1)}>Reintentar</button>
    </> : data === null ? <Loading /> : <ul className="projection-scenario-list">
      <ComparisonRow name="Agenda actual" cost={baseline} />
      {week?.scenarios.map((scenario) => {
        const matching = data.flatMap((entry) => entry.scenarios.filter((row) => row.id === scenario.id));
        const cost = { weekCents: scenario.totals.weekCents, monthCents: matching.reduce((sum, row) => sum + row.totals.monthCents, 0) };
        return <ComparisonRow key={scenario.id} name={scenario.name} cost={cost} baseline={baseline}
          skipped={matching.reduce((sum, row) => sum + row.skipped, 0)} />;
      })}
    </ul>}
  </Modal>;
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
