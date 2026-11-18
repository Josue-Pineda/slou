import { useState } from "react";
import { api, errorText, mxn } from "./api";
import { Empty, Loading, Modal, useToast } from "./ui";
import { useLoad, monthName, dayLabel } from "./Finance";

// The card fee of a month, in a sheet opened from Resumen: its line in the
// month's sheet ("Comisión de tarjeta") or the month's close ("Pegar estado de
// cuenta"). It shows what the bank kept by card type, read from the statement,
// how the terminal's deposits line up with the card sales Slou recorded, and
// the box to paste the statement. The server reads and books everything
// (worker/card-fees.ts); this only shows it.

type CardType = "debit" | "credit" | "amex" | "international" | "bank";
// The month's fee as monthTotals subtracts it (cardFeesByMonth).
export type CardFee = { cents: number; estimated: boolean; chargedCents: number; ppm: number | null; basedOn: string | null };
type Totals = {
  byType: { cardType: CardType; sales: number; deposits: number; fee: number; vat: number; net: number }[];
  salesCents: number; feeCents: number; vatCents: number; terminalFeeCents: number; terminalVatCents: number; netDepositedCents: number; effectivePpm: number | null;
};
type CardData = {
  month: string;
  statement: { id: string; bank: string; periodFrom: string; periodTo: string; printedFeesCents: number | null; readFeesMatch: boolean | null; createdAt: string } | null;
  totals: Totals;
  recordedCents: number;
  gapCents: number | null;
  days: { day: string; slouCents: number; fituneCents: number; terminalCents: number; deposits: number }[];
  expected: { basedOn: string; effectivePpm: number; feeCents: number } | null;
};
type Preview = { bank: string; period: string; periodFrom: string; periodTo: string; printedFeesCents: number | null; readFeesMatch: boolean | null; movements: unknown[]; totals: Totals };

const TYPE_LABEL: Record<CardType, string> = { debit: "Débito", credit: "Crédito", amex: "American Express", international: "Extranjera", bank: "Servicios del banco" };
const pct = (ppm: number | null) => (ppm === null ? "—" : `${(ppm / 10_000).toLocaleString("es-MX", { maximumFractionDigits: 2 })} %`);
const rateOf = (fee: number, vat: number, sales: number) => (sales ? pct(Math.round(((fee + vat) * 1_000_000) / sales)) : "—");
const dayShort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" }).replace(".", "");
const terminalOf = (t: Totals) => t.byType.filter((r) => r.cardType !== "bank").reduce((n, r) => n + r.sales, 0);

export function CardFeesSheet({ month, pasting: startPasting = false, onClose, onChanged }: { month: string; pasting?: boolean; onClose: () => void; onChanged: () => void }) {
  const { data: d, error, reload } = useLoad<CardData>(`/admin/finance/card?month=${month}`);
  const [pasting, setPasting] = useState(startPasting);
  const toast = useToast();
  const changed = () => { setPasting(false); reload(); onChanged(); };
  const remove = async () => {
    if (!d?.statement) return;
    try {
      await api(`/admin/finance/card/${d.statement.id}/void`, { method: "POST" });
      toast("Estado de cuenta quitado");
      changed();
    } catch (e) {
      toast(errorText(e), "error");
    }
  };
  const title = `Comisión de tarjeta · ${monthName(month, { month: "long" })}`;
  if (error) return <Modal title={title} onClose={onClose}><p className="error">{error}</p></Modal>;
  if (!d) return <Modal title={title} onClose={onClose}><Loading /></Modal>;
  if (pasting || !d.statement) {
    return (
      <Modal title="Pegar estado de cuenta" onClose={onClose}>
        {!d.statement && d.expected ? (
          <p className="muted">
            Mientras no lo pegues, el neto de {monthName(month, { month: "long" })} descuenta unos {mxn(d.expected.feeCents)}: {pct(d.expected.effectivePpm)} (la tasa de {monthName(d.expected.basedOn, { month: "long" })}) de {mxn(d.recordedCents)} cobrados con tarjeta.
          </p>
        ) : null}
        <PasteStatement month={month} onCancel={d.statement ? () => setPasting(false) : onClose} onSaved={changed} />
      </Modal>
    );
  }
  const t = d.totals;
  const terminal = terminalOf(t);
  const bankFees = t.feeCents + t.vatCents - t.terminalFeeCents - t.terminalVatCents;
  return (
    <Modal title={title} onClose={onClose}>
      <p>
        El banco retuvo <strong>{mxn(t.terminalFeeCents + t.terminalVatCents)}</strong> de {mxn(terminal)} cobrados en la terminal ({pct(t.effectivePpm)} con IVA); llegaron {mxn(t.netDepositedCents)}.
        Se resta del neto de las ventas.{bankFees ? ` Aparte, ${mxn(bankFees)} de servicios del banco van en Gastos.` : ""}
      </p>
      <p className="muted small">
        Estado de cuenta {d.statement.bank} del {dayLabel(d.statement.periodFrom)} al {dayLabel(d.statement.periodTo)}.
        {d.statement.readFeesMatch === true ? ` Cuadra con su «Total Comisiones» (${mxn(d.statement.printedFeesCents ?? 0)} antes de IVA).` : ""}
      </p>
      <div className="table-wrap">
        <table className="data compact">
          <thead><tr><th>Tarjeta</th><th className="num">Cobrado</th><th className="num">Comisión + IVA</th><th className="num">Tasa</th></tr></thead>
          <tbody>
            {t.byType.map((r) => (
              <tr key={r.cardType}>
                <td>{TYPE_LABEL[r.cardType]}</td>
                <td className="num">{r.sales ? mxn(r.sales) : "—"}</td>
                <td className="num">{mxn(r.fee + r.vat)}</td>
                <td className="num">{r.sales ? rateOf(r.fee, r.vat, r.sales) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Terminal contra ventas registradas</h3>
      <p className="muted small">
        En Slou hay {mxn(d.recordedCents)} en ventas con tarjeta del periodo (Nueva venta y recepción de Fitune){d.gapCents ? `: ${mxn(d.gapCents)} menos de lo que depositó la terminal` : ", igual que la terminal"}.
        La terminal deposita al día hábil siguiente; lo del fin de semana llega el lunes.
      </p>
      {d.days.length ? (
        <div className="table-wrap">
          <table className="data compact">
            <thead><tr><th>Día</th><th className="num">Nueva venta</th><th className="num">Fitune</th><th className="num">Terminal</th></tr></thead>
            <tbody>
              {d.days.map((r) => (
                <tr key={r.day}>
                  <td>{dayShort(r.day)}</td>
                  <td className="num">{r.slouCents ? mxn(r.slouCents) : "—"}</td>
                  <td className="num">{r.fituneCents ? mxn(r.fituneCents) : "—"}</td>
                  <td className="num">{r.terminalCents ? mxn(r.terminalCents) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty title="Sin ventas con tarjeta" />}
      <p className="muted small">El IVA de la comisión ({mxn(t.vatCents)}) es acreditable si tienes la factura del banco. Las ventas en línea de Fitune llegan por Stripe con su comisión ya descontada.</p>
      <div className="head-actions">
        <button type="button" className="ghost small" onClick={() => setPasting(true)}>Volver a pegar</button>
        <button type="button" className="ghost small" onClick={remove}>Quitar estado de cuenta</button>
      </div>
    </Modal>
  );
}

// Paste → preview (what was read, checked against the printed total) → save.
function PasteStatement({ month, onCancel, onSaved }: { month: string; onCancel: () => void; onSaved: () => void }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const read = async () => {
    setBusy(true); setError(null);
    try { setPreview(await api<Preview>("/admin/finance/card/preview", { method: "POST", body: { text } })); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api("/admin/finance/card", { method: "POST", body: { text } });
      toast("Estado de cuenta guardado; el neto ya descuenta la comisión");
      onSaved();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const p = preview;
  if (!p) {
    return (
      <>
        <p className="muted">Abre el PDF del banco, selecciona todo (⌘A), cópialo y pégalo aquí. Solo se leen los movimientos de la terminal y las comisiones.</p>
        <label htmlFor="statement-text" className="tag">Texto del estado de cuenta</label>
        <textarea id="statement-text" className="msg-text" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Periodo DEL 01/10/2026 AL 31/10/2026 …" />
        {error ? <p className="error">{error}</p> : null}
        <div className="head-actions">
          <button type="button" onClick={read} disabled={busy || text.trim().length < 20}>{busy ? "Leyendo…" : "Leer"}</button>
          <button type="button" className="ghost" onClick={onCancel}>Cancelar</button>
        </div>
      </>
    );
  }
  return (
    <>
      <p>
        {p.bank}, del {dayLabel(p.periodFrom)} al {dayLabel(p.periodTo)}: {p.movements.length} movimientos de tarjeta y comisiones.
        {p.period !== month ? <strong> Se guardará en {monthName(p.period)}, no en {monthName(month)}.</strong> : null}
      </p>
      <ul className="steps">
        <li>Cobrado en la terminal: <strong>{mxn(terminalOf(p.totals))}</strong></li>
        <li>Comisión de la terminal con IVA: <strong>{mxn(p.totals.terminalFeeCents + p.totals.terminalVatCents)}</strong> ({pct(p.totals.effectivePpm)})</li>
        <li>Servicios del banco con IVA: <strong>{mxn(p.totals.feeCents + p.totals.vatCents - p.totals.terminalFeeCents - p.totals.terminalVatCents)}</strong></li>
      </ul>
      {p.readFeesMatch === true ? <p className="muted">Cuadra con el «Total Comisiones» del estado de cuenta ({mxn(p.printedFeesCents ?? 0)} antes de IVA).</p> : null}
      {p.readFeesMatch === false ? <p className="error">No cuadra: el estado de cuenta dice {mxn(p.printedFeesCents ?? 0)} de comisiones y se leyeron {mxn(p.totals.feeCents)}. Revisa que pegaste todas las páginas.</p> : null}
      {p.readFeesMatch === null ? <p className="muted">No se encontró el «Total Comisiones» para comprobar la lectura.</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="head-actions">
        <button type="button" onClick={save} disabled={busy || p.readFeesMatch === false}>{busy ? "Guardando…" : "Guardar"}</button>
        <button type="button" className="ghost" onClick={() => setPreview(null)}>Cambiar texto</button>
      </div>
    </>
  );
}
