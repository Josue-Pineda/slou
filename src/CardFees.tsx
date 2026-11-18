import { useState } from "react";
import { api, errorText, mxn, pesos } from "./api";
import { Loading, useToast } from "./ui";
import { useLoad, dayLabel } from "./Finance";

// Inside Fitune's sheet in Resumen: what charging its card sales cost. Online
// packages go through Stripe (Fitune Pay), front-desk ones through the bank's
// terminal; each at its fixed rate (worker/card-fees.ts, payment_fee_rates).
// The bank statement pasted here only checks the terminal's rate and shows
// what the terminal charged with no card sale recorded.

type RateId = "terminal" | "stripe";
type Rate = { id: RateId; label: string; ratePpm: number | null; fixedCents: number; vatPpm: number; source: string | null };
type Channel = { chargedCents: number; charges: number; feeCents: number };
export type MonthFees = {
  fitune: { web: Channel; pos: Channel; feeCents: number };
  counter: { chargedCents: number; feeCents: number; byCategory: Record<string, number> };
  feeCents: number;
  missing: RateId[];
};
type CardType = "debit" | "credit" | "amex" | "international" | "bank";
type Totals = { byType: { cardType: CardType; sales: number; deposits: number; fee: number; vat: number }[]; feeCents: number; vatCents: number; terminalFeeCents: number; terminalVatCents: number; effectivePpm: number | null };
type CardData = {
  rates: { terminal: Rate; stripe: Rate };
  fees: MonthFees;
  statement: { id: string; bank: string; periodFrom: string; periodTo: string; printedFeesCents: number | null; readFeesMatch: boolean | null } | null;
  check: { actualCents: number; atRateCents: number } | null;
  totals: Totals;
  recordedCents: number;
  gapCents: number | null;
  days: { day: string; slouCents: number; fituneCents: number; terminalCents: number }[];
};
type Preview = { bank: string; periodFrom: string; periodTo: string; printedFeesCents: number | null; readFeesMatch: boolean | null; movements: unknown[]; totals: Totals };

const pct = (ppm: number | null) => (ppm === null ? "—" : `${(ppm / 10_000).toLocaleString("es-MX", { maximumFractionDigits: 2 })} %`);
const rateText = (r: Rate) => (r.ratePpm === null ? "tarifa pendiente" : `${pct(r.ratePpm)}${r.fixedCents ? ` + ${mxn(r.fixedCents)}` : ""} + IVA`);
const dayShort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" }).replace(".", "");

export function FituneFees({ month, onChanged }: { month: string; onChanged: () => void }) {
  const { data: d, error, reload } = useLoad<CardData>(`/admin/finance/card?month=${month}`);
  const [mode, setMode] = useState<null | "paste" | RateId>(null);
  const toast = useToast();
  const changed = () => { setMode(null); reload(); onChanged(); };
  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  const f = d.fees.fitune;
  const rows = [
    { key: "stripe" as const, label: "En línea (Stripe)", ch: f.web, rate: d.rates.stripe },
    { key: "terminal" as const, label: "Terminal del estudio", ch: f.pos, rate: d.rates.terminal },
  ];
  const remove = async () => {
    if (!d.statement) return;
    try { await api(`/admin/finance/card/${d.statement.id}/void`, { method: "POST" }); toast("Estado de cuenta quitado"); changed(); }
    catch (e) { toast(errorText(e), "error"); }
  };
  const terminalSales = d.totals.byType.filter((t) => t.cardType !== "bank").reduce((n, t) => n + t.sales, 0);
  return (
    <div className="fee-detail">
      <h3>Cobros con tarjeta</h3>
      <div className="table-wrap">
        <table className="data compact">
          <thead><tr><th>Cobro</th><th className="num">Cobrado</th><th className="num">Comisión</th><th className="num">Neto</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.label}<span className="muted block">{rateText(r.rate)}</span></td>
                <td className="num">{mxn(r.ch.chargedCents)}</td>
                <td className="num">{r.rate.ratePpm === null && r.ch.chargedCents ? "—" : mxn(r.ch.feeCents)}</td>
                <td className="num">{mxn(r.ch.chargedCents - r.ch.feeCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.fees.missing.includes("stripe") ? <p className="error">Falta la tarifa de Stripe: las ventas en línea todavía no descuentan su comisión.</p> : null}
      <p className="muted small">El efectivo y las transferencias no pagan comisión.</p>
      <div className="head-actions">
        <button type="button" className="ghost small" onClick={() => setMode("stripe")}>Tarifa de Stripe</button>
        <button type="button" className="ghost small" onClick={() => setMode("terminal")}>Tarifa de la terminal</button>
      </div>
      {mode === "stripe" || mode === "terminal" ? <RateForm rate={d.rates[mode]} onCancel={() => setMode(null)} onSaved={changed} /> : null}

      <h3>Estado de cuenta del banco</h3>
      {d.statement && d.check ? (
        <>
          <p className="muted small">
            {d.statement.bank}, del {dayLabel(d.statement.periodFrom)} al {dayLabel(d.statement.periodTo)}. La terminal depositó {mxn(terminalSales)} y el banco retuvo {mxn(d.check.actualCents)};
            con la tarifa serían {mxn(d.check.atRateCents)}{d.check.actualCents === d.check.atRateCents ? " (cuadra)" : ` (${mxn(Math.abs(d.check.actualCents - d.check.atRateCents))} de diferencia${d.check.actualCents > d.check.atRateCents ? "; AMEX y las tarjetas extranjeras cobran más" : ""})`}.
          </p>
          {d.gapCents ? <p className="muted small">En Fitune y Nueva venta hay {mxn(d.recordedCents)} cobrados con tarjeta en el periodo: {mxn(d.gapCents)} de la terminal no tienen venta con tarjeta registrada (o se registraron como efectivo).</p> : null}
          <details>
            <summary>Día por día</summary>
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Día</th><th className="num">Fitune</th><th className="num">Nueva venta</th><th className="num">Terminal</th></tr></thead>
                <tbody>
                  {d.days.map((r) => (
                    <tr key={r.day}><td>{dayShort(r.day)}</td><td className="num">{r.fituneCents ? mxn(r.fituneCents) : "—"}</td><td className="num">{r.slouCents ? mxn(r.slouCents) : "—"}</td><td className="num">{r.terminalCents ? mxn(r.terminalCents) : "—"}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {mode !== "paste" ? (
            <div className="head-actions">
              <button type="button" className="ghost small" onClick={() => setMode("paste")}>Volver a pegar</button>
              <button type="button" className="ghost small" onClick={remove}>Quitar estado de cuenta</button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p className="muted small">Pégalo para comprobar la tarifa de la terminal y ver cobros que no se registraron como tarjeta.</p>
          {mode !== "paste" ? <div className="head-actions"><button type="button" className="ghost small" onClick={() => setMode("paste")}>Pegar estado de cuenta</button></div> : null}
        </>
      )}
      {mode === "paste" ? <PasteStatement onCancel={() => setMode(null)} onSaved={changed} /> : null}
    </div>
  );
}

function RateForm({ rate, onCancel, onSaved }: { rate: Rate; onCancel: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ pct: rate.ratePpm === null ? "" : String(rate.ratePpm / 10_000), fixed: rate.fixedCents ? String(rate.fixedCents / 100) : "", source: rate.source ?? "" });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/admin/finance/fee-rates/${rate.id}`, { method: "PUT", body: { ratePpm: f.pct.trim() ? Math.round(Number(f.pct) * 10_000) : null, fixedCents: f.fixed.trim() ? pesos(f.fixed) : 0, source: f.source || null } });
      onSaved();
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <form className="correct-form" onSubmit={submit}>
      <div className="correct-row">
        <label>% antes de IVA<input inputMode="decimal" placeholder="Ej. 3.6" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></label>
        <label>Fijo por cobro, antes de IVA<input inputMode="decimal" placeholder="$" value={f.fixed} onChange={(e) => setF({ ...f, fixed: e.target.value })} /></label>
      </div>
      <label>De dónde sale<input maxLength={200} placeholder="Ej. reporte de pagos de Fitune" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></label>
      {error ? <p className="error">{error}</p> : null}
      <div className="head-actions"><button type="submit" className="primary small">Guardar tarifa</button><button type="button" className="link small" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

// Paste → preview (what was read, checked against the printed total) → save.
function PasteStatement({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const read = () => run(async () => setPreview(await api<Preview>("/admin/finance/card/preview", { method: "POST", body: { text } })));
  const save = () => run(async () => { await api("/admin/finance/card", { method: "POST", body: { text } }); toast("Estado de cuenta guardado"); onSaved(); });
  const p = preview;
  if (!p) {
    return (
      <div className="correct-form">
        <label htmlFor="statement-text">Texto del estado de cuenta (abre el PDF, ⌘A, ⌘C y pega)</label>
        <textarea id="statement-text" className="msg-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Periodo DEL 01/10/2026 AL 31/10/2026 …" />
        {error ? <p className="error">{error}</p> : null}
        <div className="head-actions">
          <button type="button" className="primary small" onClick={read} disabled={busy || text.trim().length < 20}>{busy ? "Leyendo…" : "Leer"}</button>
          <button type="button" className="link small" onClick={onCancel}>Cancelar</button>
        </div>
      </div>
    );
  }
  const t = p.totals;
  return (
    <div className="correct-form">
      <p>
        {p.bank}, del {dayLabel(p.periodFrom)} al {dayLabel(p.periodTo)}: {p.movements.length} movimientos de tarjeta y comisiones. La terminal retuvo {mxn(t.terminalFeeCents + t.terminalVatCents)} ({pct(t.effectivePpm)} con IVA); servicios del banco {mxn(t.feeCents + t.vatCents - t.terminalFeeCents - t.terminalVatCents)}, que van a Gastos.
      </p>
      {p.readFeesMatch === true ? <p className="muted small">Cuadra con el «Total Comisiones» ({mxn(p.printedFeesCents ?? 0)} antes de IVA).</p> : null}
      {p.readFeesMatch === false ? <p className="error">No cuadra: el estado de cuenta dice {mxn(p.printedFeesCents ?? 0)} de comisiones y se leyeron {mxn(t.feeCents)}. Revisa que pegaste todas las páginas.</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="head-actions">
        <button type="button" className="primary small" onClick={save} disabled={busy || p.readFeesMatch === false}>{busy ? "Guardando…" : "Guardar"}</button>
        <button type="button" className="link small" onClick={() => setPreview(null)}>Cambiar texto</button>
      </div>
    </div>
  );
}
