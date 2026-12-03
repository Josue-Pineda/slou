import { useEffect, useState } from "react";
import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronDown, Clock, Upload, X } from "lucide-react";
import { api, mxn, pesos } from "./api";
import { dayLabel, defaultDay, monthName, useAction, useLoad, useVoid } from "./Finance";
import { invoiceMath, invoicePayment, pct, ratesFor, splitWithVat, subtotalFrom, type InvoiceKind } from "../worker/tax";
import { consumeNewParam, Loading, Modal, useToast } from "./ui";

// Finanzas → Facturas: a calculator per platform (each one works the invoice out
// the way that platform pays), the month's taxes (RESICO, on what was collected),
// the invoices with their path (por timbrar → timbrada → cobrada), and the
// customers' fiscal data. The CFDI itself is stamped in the SAT portal: each
// invoice gives the fields to copy there and takes back its folio fiscal.

type PaymentMethod = "PUE" | "PPD";
interface Invoice { id: string; issuedOn: string; period: string; customerId: string | null; incomeEntryId: string | null; customer: string; rfc: string | null; kind: InvoiceKind; vatCents: number | null; vatPpm: number; isrRetPpm: number; vatRetPpm: number; paymentMethod: PaymentMethod; paymentUuid: string | null; sourceId: string | null; source: string | null; concept: string | null; subtotalCents: number; uuid: string | null; paidOn: string | null; receivedCents: number | null; withholdingsConfirmed: number; voidedAt: string | null }
interface Platform {
  key: string; name: string; sourceId: string | null;
  perClass?: boolean; classes?: number; classRateCents?: number | null;
  visits: number; paidVisits?: number; noShows: number; clients: number;
  incomeCents: number; collectedCents?: number; openInvoiceCents?: number; reportedVisits: number | null;
  visitRateCents: number | null; visitNetCents?: number | null; expectedCents: number | null; perVisitCents: number | null;
  people: { id: string; name: string; visits: number }[]; checkins?: number | null; unconfirmed?: number; unmatched?: { date: string; name: string | null }[];
}

const KIND: Record<InvoiceKind, string> = { moral: "Empresa (retiene)", general: "Persona o público" };
const FROM = { subtotal: "Subtotal (sin IVA)", deposit: "Total del CFDI (después de retenciones)", with_vat: "Precio con IVA incluido" } as const;
type From = keyof typeof FROM;
const withholdings = (c: { kind: InvoiceKind; retainsVat: number | boolean }) =>
  c.kind === "moral" ? `retiene ISR 1.25 %${c.retainsVat ? " y 2/3 del IVA" : ", no IVA"}` : "no retiene nada";
const stored = (i: Invoice) => ({ vat: i.vatPpm, isrRet: i.isrRetPpm, vatRet: i.vatRetPpm });
const mathOf = (i: Invoice) => invoiceMath(i.subtotalCents, stored(i), i.vatCents);
const pesos2 = (cents: number) => (cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const METHOD: Record<PaymentMethod, { method: string; form: string }> = {
  PUE: { method: "PUE Pago en una sola exhibición", form: "03 Transferencia electrónica" },
  PPD: { method: "PPD Pago en parcialidades o diferido", form: "99 Por definir" },
};

// ---------------------------------------------------------------- Calculators

// How each customer's invoice is worked out (tax_customers.calculator):
// - classes: Koltin pays per class given; classes × its class rate = subtotal.
// - visits: Fitpass pays visits × $80 with VAT included (243 × 80 = 19,440 →
//   subtotal 16,758.62, as on its CFDI folio 18 of July 2026).
// - totalpass: TotalPass emails "Total visitas con comisión" (with VAT) and splits
//   it its way (splitWithVat). The SAT portal works the VAT out itself, so the
//   stamped CFDI can be a cent below TotalPass's figure; the invoice keeps the
//   CFDI's numbers (seen on CFDI 6DF6101B, 5-nov-2026).
// - pending: Wellhub, whose rules are not known yet: no calculation.
type Calculator = "classes" | "visits" | "totalpass" | "pending";
const CALC: Record<Calculator, string> = { classes: "Clases × tarifa (subtotal)", visits: "Visitas × tarifa, con IVA incluido", totalpass: "Total visitas con comisión (TotalPass)", pending: "Reglas por definir" };
const CALC_ORDER: Calculator[] = ["classes", "visits", "totalpass", "pending"];
interface CalcInput { value: string; by: "qty" | "total" }
// What a calculator needs from the month: the rate and the count to start from.
interface CalcCtx { rate: (c: Customer) => number | null; prefill: (c: Customer) => CalcInput }

function calcOf(c: Customer, input: CalcInput, rateCents: number | null) {
  const rates = ratesFor(c.kind, !!c.retainsVat);
  const n = input.value.trim() ? (input.by === "qty" ? Number(input.value) : pesos(input.value)) : 0;
  const okQty = input.by === "qty" ? Number.isInteger(n) && n > 0 && !!rateCents : Number.isFinite(n) && n > 0;
  if (!okQty || c.calculator === "pending" || !c.calculator) return { subtotal: 0, rates, gross: 0, qty: 0 };
  const qty = input.by === "qty" ? n : 0;
  if (c.calculator === "classes") return { subtotal: qty * rateCents!, rates, gross: 0, qty };
  const gross = input.by === "qty" ? qty * rateCents! : n;
  if (c.calculator === "visits") return { subtotal: subtotalFrom(gross, "with_vat", rates), rates, gross, qty };
  return { subtotal: splitWithVat(gross, rates.vat).subtotal, rates, gross, qty, tpVat: splitWithVat(gross, rates.vat).vat };
}

function PlatformCalc({ customer: c, input, onChange, rateCents, autoFocus }: { customer: Customer; input: CalcInput; onChange: (v: CalcInput) => void; rateCents: number | null; autoFocus?: boolean }) {
  if (c.calculator === "pending") {
    return <p className="muted">Reglas por definir: falta un corte o un CFDI de {c.sourceName ?? c.name} para saber cómo manda el monto y qué retiene. Mientras, factura con «Nueva factura» y el subtotal que te pidan.</p>;
  }
  const r = calcOf(c, input, rateCents);
  const m = invoiceMath(r.subtotal, r.rates, r.tpVat);
  const cfdi = invoiceMath(r.subtotal, r.rates);
  const field = (label: string, by: CalcInput["by"], placeholder: string, hint?: string) => (
    <label><span className="tag">{label}</span>
      <input required autoFocus={autoFocus} inputMode={by === "qty" ? "numeric" : "decimal"} placeholder={placeholder} value={input.by === by ? input.value : ""}
        onChange={(e) => onChange({ value: e.target.value, by })} />
      {hint ? <span className="muted small block">{hint}</span> : null}
    </label>
  );
  return (
    <div className="platform-calc">
      {c.calculator === "classes" ? (
        rateCents ? field("Clases del mes", "qty", "0", `× ${mxn(rateCents)} por clase, sin IVA`) : <p className="neg small">Falta la tarifa por clase en Configuración → Catálogos.</p>
      ) : c.calculator === "visits" ? (
        <>
          {rateCents ? field("Visitas del mes", "qty", "0", `× ${mxn(rateCents)} cada una, con IVA`) : null}
          {field(rateCents ? "O el total con IVA" : "Total con IVA", "total", "$")}
        </>
      ) : (
        field("Total visitas con comisión", "total", "$ del correo de TotalPass", "Ya trae el IVA; abajo, como lo calcula TotalPass.")
      )}
      {r.subtotal ? (
        <div className="tax-lines">
          {r.gross && c.calculator === "visits" ? <Row label={r.qty ? `${r.qty} visitas × ${mxn(rateCents!)}` : "Total con IVA"} note="lo que reporta la plataforma" cents={r.gross} /> : null}
          {c.calculator === "classes" ? <Row label={`${r.qty} ${r.qty === 1 ? "clase" : "clases"} × ${mxn(rateCents!)}`} cents={r.subtotal} /> : null}
          <Row label="Subtotal" cents={m.subtotal} />
          <Row label="IVA trasladado" note={"16 %"} cents={m.vat} sign="+" />
          {m.isrRet ? <Row label="ISR retenido" note={"1.25 %"} cents={m.isrRet} sign="−" /> : null}
          {m.vatRet ? <Row label="IVA retenido" note={pct(r.rates.vatRet)} cents={m.vatRet} sign="−" /> : null}
          <Row label={c.calculator === "totalpass" ? "Total según TotalPass" : "Total del CFDI"} cents={m.total} strong />
          {c.calculator === "classes" && m.vatRet !== Math.round(m.vat * 2 / 3) && m.vatRet > 0 ? <p className="muted small">La tasa 0.106667 del SAT y el redondeo a centavos dan una retención de {mxn(m.vatRet)}.</p> : null}
          {cfdi.total !== m.total ? <p className="muted small">En el CFDI el portal del SAT calcula el IVA: {pesos2(cfdi.vat)} y total {pesos2(cfdi.total)}, {pesos2(Math.abs(m.total - cfdi.total))} {m.total > cfdi.total ? "menos" : "más"} que TotalPass. Así se guarda la factura.</p> : null}
        </div>
      ) : null}
      <p className="muted small">Método de pago {c.paymentMethod} · forma {METHOD[c.paymentMethod].form}{c.paymentMethod === "PPD" ? ". Al cobrarla falta emitir el CFDI de pago (complemento)." : ""}</p>
    </div>
  );
}

function PlatformCard({ customer: c, month, ctx, onCreate }: { customer: Customer; month: string; ctx: CalcCtx; onCreate: (input: CalcInput) => void }) {
  const [input, setInput] = useState<CalcInput>(() => ctx.prefill(c));
  const rate = ctx.rate(c);
  const ok = calcOf(c, input, rate).subtotal > 0;
  return (
    <article className="calc-card">
      <h3>{c.sourceName ?? c.name}</h3>
      <p className="muted small">{c.name} · {withholdings(c)}{c.calculator !== "pending" ? ` · ${c.paymentMethod}` : ""}{missingFor(c).length ? <span className="neg"> · falta {missingFor(c).join(", ")}</span> : null}</p>
      <PlatformCalc customer={c} input={input} onChange={setInput} rateCents={rate} />
      {c.calculator !== "pending" ? <button type="button" className="primary" disabled={!ok} onClick={() => onCreate(input)}>Crear factura de {monthName(month, { month: "long" })}</button> : null}
    </article>
  );
}

function VatToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <label className="toggle"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> También retiene IVA (10.6667&nbsp;%)</label>;
}

function Row({ label, cents, sign, strong, note }: { label: string; cents: number; sign?: "+" | "−"; strong?: boolean; note?: string }) {
  return (
    <div className={strong ? "line strong" : "line"}>
      <span>{label}{note ? <span className="muted small"> · {note.replace(/ %/g, "\u00a0%")}</span> : null}</span>
      <span className="num">{sign ? `${sign} ` : ""}{mxn(cents)}</span>
    </div>
  );
}

// ---------------------------------------------------------------- Invoices

interface Customer { id: string; name: string; rfc: string | null; kind: InvoiceKind; retainsVat: number; regime: string | null; zip: string | null; cfdiUse: string | null; productKey: string | null; unitKey: string | null; concept: string | null; sourceId: string | null; sourceName: string | null; calculator: Calculator | null; paymentMethod: PaymentMethod; active: number }
interface Issuer { name: string; rfc: string; regime: string; zip: string }
interface OpenIncome { id: string; sourceId: string; period: string; receivedOn: string | null; amountCents: number }
interface Taxes { subtotal: number; vat: number; isrRet: number; vatRet: number; count: number; pendingWithholdings: number; rate: number; isr: number; isrDue: number; isrInFavor: number; vatDue: number; vatInFavor: number; vatCredit: number; vatCreditCount: number; deadline: string }
interface MonthData { month: string; invoices: Invoice[]; customers: Customer[]; issuer: Issuer | null; taxes: Taxes; year: { collectedCents: number; limitCents: number }; counter: { salesCents: number; sales: number; globalCents: number }; openIncome: OpenIncome[]; classes: { sourceId: string; rateCents: number; classes: number }[] }

const GLOBAL = "txc-publico";
const today = () => new Date().toLocaleDateString("en-CA");
const status = (i: Invoice) => (i.voidedAt ? "Cancelada" : i.paidOn ? "Cobrada" : i.uuid ? "Timbrada" : "Por timbrar");
const STATUS_CHIP: Record<string, string> = { "Por timbrar": "chip warn", Timbrada: "chip", Cobrada: "chip move-restock", Cancelada: "chip move-void" };
const conceptFor = (c: Customer | undefined, month: string) => (c?.concept ?? "").replace("{mes}", cap(monthName(month, { month: "long" })));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Invoices({ month }: { month: string }) {
  const voidRow = useVoid();
  const { data, error, reload } = useLoad<MonthData>(`/admin/invoices?month=${month}`);
  const p = useLoad<{ platforms: Platform[] }>(`/admin/finance/platforms?month=${month}`);
  const [modal, setModal] = useState<null | { kind: "new"; preset?: Partial<NewPreset> } | { kind: "open"; id: string } | { kind: "customer"; customer?: Customer } | { kind: "issuer" }>(null);
  useEffect(() => {
    if (data && consumeNewParam()) setModal({ kind: "new" });
  }, [data]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;
  const t = data.taxes;
  const live = data.invoices.filter((i) => !i.voidedAt);
  const toStamp = live.filter((i) => !i.uuid && !i.paidOn).length;
  const toCollect = live.filter((i) => !i.paidOn).length;
  const globalMissing = Math.max(0, data.counter.salesCents - data.counter.globalCents);
  const open = modal?.kind === "open" ? data.invoices.find((i) => i.id === modal.id) : undefined;
  const yearPct = Math.min(100, Math.round((data.year.collectedCents / data.year.limitCents) * 1000) / 10);
  const after = (id?: string) => { reload(); setModal(id ? { kind: "open", id } : null); };
  const toComplement = live.filter((i) => i.paymentMethod === "PPD" && i.paidOn && !i.paymentUuid).length;
  const active = data.customers.filter((c) => c.active);
  const platforms = p.data?.platforms ?? [];
  const platformOf = (c: Customer) => platforms.find((x) => x.sourceId && x.sourceId === c.sourceId);
  const ctx: CalcCtx = {
    rate: (c) => c.calculator === "classes" ? data.classes.find((k) => k.sourceId === c.sourceId)?.rateCents || null : c.calculator === "visits" ? platformOf(c)?.visitRateCents ?? null : null,
    prefill: (c) => {
      if (c.calculator === "classes") { const n = data.classes.find((k) => k.sourceId === c.sourceId)?.classes; return { value: n ? String(n) : "", by: "qty" }; }
      if (c.calculator === "visits") { const x = platformOf(c); const n = x?.reportedVisits ?? x?.visits; return x?.visitRateCents ? { value: n ? String(n) : "", by: "qty" } : { value: "", by: "total" }; }
      return { value: "", by: "total" };
    },
  };
  const calcs = active.filter((c) => c.calculator).sort((a, b) => CALC_ORDER.indexOf(a.calculator!) - CALC_ORDER.indexOf(b.calculator!));

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "new" })}>Nueva factura</button>
      </div>

      {p.data || p.error ? (
        <section className="panel calc-panel">
          <h2>Calculadoras</h2>
          <p className="muted small">Cada plataforma con su regla: escribe el conteo o el monto y crea la factura con el cálculo listo.</p>
          <div className="calc-grid">
            {calcs.map((c) => <PlatformCard key={`${c.id}-${month}`} customer={c} month={month} ctx={ctx} onCreate={(calc) => setModal({ kind: "new", preset: { customerId: c.id, calc } })} />)}
          </div>
        </section>
      ) : <Loading />}

      <section className="panel">
        <h2>Impuestos de {monthName(month, { month: "long" })}</h2>
        <div className="kpis">
          <div className="kpi feature"><span className="tag">ISR por pagar</span><strong>{mxn(t.isrDue)}</strong><span className="muted">{pct(t.rate)} de {mxn(t.subtotal)}{t.isrRet ? `, menos ${mxn(t.isrRet)} retenido` : ""}</span></div>
          <div className="kpi feature"><span className="tag">IVA por pagar</span><strong>{mxn(t.vatDue)}</strong><span className="muted">{mxn(t.vat)} cobrado{t.vatRet ? ` − ${mxn(t.vatRet)} retenido` : ""}{t.vatCredit ? ` − ${mxn(t.vatCredit)} de gastos` : ""}</span></div>
          <div className="kpi"><span className="tag">Se declara a más tardar</span><strong>{dayLabel(t.deadline)}</strong><span className="muted">{t.count} {t.count === 1 ? "factura cobrada" : "facturas cobradas"} en el mes</span></div>
        </div>
        {t.isrInFavor ? <p className="muted small">Te retuvieron {mxn(t.isrInFavor)} más del ISR que te toca: queda a tu favor.</p> : null}
        {t.vatInFavor ? <p className="muted small">El IVA de tus gastos y el retenido suman {mxn(t.vatInFavor)} más que el IVA cobrado: queda a tu favor para los meses siguientes.</p> : null}
        {t.pendingWithholdings > 0 ? <p className="notice">{t.pendingWithholdings === 1 ? "Una factura cobrada tiene" : `${t.pendingWithholdings} facturas cobradas tienen`} un depósito mayor al total del CFDI. Confirma las retenciones en el detalle para aplicarlas a este cálculo mensual.</p> : null}
        {!t.vatCredit ? <p className="muted small">Ningún gasto del mes tiene su IVA registrado, así que no se está restando. Regístralo en Gastos → + factura (renta, luz, teléfono, suscripciones).</p> : null}
        <details className="more">
          <summary>Cómo se calcula</summary>
          <div className="tax-lines">
            <Row label="Subtotal cobrado" note={`${t.count} ${t.count === 1 ? "factura" : "facturas"}, sin IVA`} cents={t.subtotal} />
            <Row label="ISR RESICO" note={`tasa ${pct(t.rate)} por cobrar ${mxn(t.subtotal)} en el mes`} cents={t.isr} />
            <Row label="ISR que ya te retuvieron" note={"1.25\u00a0% de cada empresa"} cents={t.isrRet} sign="−" />
            <Row label="ISR por pagar" cents={t.isrDue} strong />
            <Row label="IVA trasladado cobrado" cents={t.vat} />
            <Row label="IVA retenido" cents={t.vatRet} sign="−" />
            <Row label="IVA de tus gastos con factura" note={t.vatCreditCount ? `${t.vatCreditCount} ${t.vatCreditCount === 1 ? "gasto" : "gastos"}` : "regístralo en Gastos → + factura"} cents={t.vatCredit} sign="−" />
            <Row label="IVA por pagar" cents={t.vatDue} strong />
          </div>
          <p className="muted small">RESICO paga sobre lo <strong>cobrado</strong> en el mes, sin IVA (LISR 113-E; LIVA 1o.-B y 5-D): una factura de octubre que se cobra en noviembre cuenta en noviembre. Es un estimado para planear; la declaración la confirma tu contador.</p>
        </details>
        <div className="tax-lines">
          <Row label={`Cobrado en ${month.slice(0, 4)}`} note={`${yearPct}\u00a0% del límite de RESICO`} cents={data.year.collectedCents} />
          <div className="meter" aria-hidden="true"><span style={{ width: `${yearPct}%` }} /></div>
        </div>
      </section>

      {toStamp || globalMissing || toComplement ? (
        <div className="notices invoice-notices">
          {toComplement ? <p className="notice">{toComplement === 1 ? "1 factura PPD cobrada no tiene" : `${toComplement} facturas PPD cobradas no tienen`} su CFDI de pago (complemento): emítelo en el portal del SAT citando el folio de la factura y pega aquí su folio.</p> : null}
          {toStamp ? <p className="notice">{toStamp === 1 ? "1 factura está" : `${toStamp} facturas están`} por timbrar: ábrela, cópiala al portal del SAT y pega aquí el folio fiscal.</p> : null}
          {globalMissing ? (
            <p className="notice">Ventas de mostrador de {monthName(month, { month: "long" })} sin factura global: {mxn(globalMissing)} ({data.counter.sales} ventas).{" "}
              <button className="link" onClick={() => setModal({ kind: "new", preset: { customerId: GLOBAL, amount: String(globalMissing / 100), from: "with_vat", paid: true } })}>Armar factura global</button>
            </p>
          ) : null}
        </div>
      ) : null}

      <section className="panel">
        <h2>Facturas</h2>
        <p className="muted small">Las de {monthName(month, { month: "long" })}, las cobradas este mes y las que siguen pendientes de meses anteriores.{toCollect ? ` ${toCollect} por cobrar.` : ""}</p>
        {data.invoices.length === 0 ? <p className="muted">Aún no hay facturas. Con "Nueva factura" eliges el cliente y el monto; la app calcula IVA y retenciones y te da los datos para el portal del SAT.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Mes</th><th>Cliente</th><th className="num">Subtotal</th><th className="num">IVA</th><th className="num">Retenido</th><th className="num">Total</th><th>Estado</th></tr></thead>
              <tbody>
                {data.invoices.map((i) => {
                  const m = mathOf(i);
                  const s = status(i);
                  return (
                    <tr key={i.id} className={i.voidedAt ? "voided clickable" : "clickable"} onClick={() => setModal({ kind: "open", id: i.id })}>
                      <td>{cap(monthName(i.period, { month: "short" }).replace(".", ""))}<span className="muted block">{dayLabel(i.issuedOn)}</span></td>
                      <td><button className="link" data-invoice-state={i.voidedAt ? "voided" : i.paidOn ? "paid" : "open"} data-payment-method={i.paymentMethod} onClick={(e) => { e.stopPropagation(); setModal({ kind: "open", id: i.id }); }}>{i.customer}</button><span className="muted block">{i.concept ?? i.rfc ?? KIND[i.kind]}</span></td>
                      <td className="num">{mxn(m.subtotal)}</td><td className="num">{mxn(m.vat)}</td>
                      <td className="num">{m.isrRet + m.vatRet ? `− ${mxn(m.isrRet + m.vatRet)}` : "—"}</td>
                      <td className="num"><strong>{mxn(m.total)}</strong></td>
                      <td><span className={STATUS_CHIP[s]}>{s}</span>{i.paidOn ? <span className="muted block">{dayLabel(i.paidOn)}</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <details className="more">
        <summary>Clientes fiscales ({data.customers.filter((c) => c.active).length})</summary>
        <ul className="changes">
          {data.customers.map((c) => (
            <li key={c.id} className={c.active ? "" : "muted"}>
              <button className="link" onClick={() => setModal({ kind: "customer", customer: c })}><strong>{c.name}</strong></button>
              {" · "}{c.rfc ?? "sin RFC"} · {c.kind === "moral" ? `retiene ISR 1.25\u00a0%${c.retainsVat ? " e IVA" : ""}` : "no retiene"}
              {c.calculator ? ` · ${CALC[c.calculator].toLowerCase()}` : ""}{c.paymentMethod === "PPD" ? " · PPD" : ""}
              {missingFor(c).length ? <span className="neg"> · falta {missingFor(c).join(", ")}</span> : null}
            </li>
          ))}
        </ul>
        <div className="head-actions">
          <button type="button" className="secondary" onClick={() => setModal({ kind: "customer" })}>Agregar cliente</button>
          <button type="button" className="secondary" onClick={() => setModal({ kind: "issuer" })}>Tus datos fiscales</button>
        </div>
      </details>

      {modal?.kind === "new" ? <NewInvoice month={month} customers={active} ctx={ctx} preset={modal.preset} onClose={() => setModal(null)} onSaved={after} onNewCustomer={() => setModal({ kind: "customer" })} /> : null}
      {open ? <InvoiceDetail inv={open} data={data} onClose={() => setModal(null)} onSaved={() => reload()} onVoid={() => voidRow(`/admin/invoices/${open.id}`, "Factura cancelada", () => { setModal(null); reload(); })} onEditCustomer={(c) => setModal({ kind: "customer", customer: c })} /> : null}
      {modal?.kind === "customer" ? <CustomerForm customer={modal.customer} platforms={p.data?.platforms ?? []} onClose={() => setModal(null)} onSaved={() => after()} /> : null}
      {modal?.kind === "issuer" ? <IssuerForm issuer={data.issuer} onClose={() => setModal(null)} onSaved={() => after()} /> : null}
    </>
  );
}

const missingFor = (c: Customer) => [!c.rfc && "RFC", !c.regime && "régimen", !c.zip && c.id !== GLOBAL && "CP", !c.cfdiUse && "uso CFDI"].filter(Boolean) as string[];

interface NewPreset { customerId: string; amount: string; from: From; paid: boolean; calc: CalcInput }

// One way to make an invoice: a platform with a calculator brings it here (and
// picking that customer shows it); anyone else takes a free amount.
function NewInvoice({ month, customers, ctx, preset, onClose, onSaved, onNewCustomer }: { month: string; customers: Customer[]; ctx: CalcCtx; preset?: Partial<NewPreset>; onClose: () => void; onSaved: (id: string) => void; onNewCustomer: () => void }) {
  const act = useAction();
  const first = customers.find((c) => c.id === preset?.customerId) ?? customers.find((c) => c.id !== GLOBAL);
  const [f, setF] = useState({ customerId: first?.id ?? "", amount: preset?.amount ?? "", from: preset?.from ?? (first?.id === GLOBAL ? "with_vat" : "subtotal") as From, issuedOn: defaultDay(month), concept: conceptFor(first, month), paid: preset?.paid ?? false,
    calc: preset?.calc ?? (first?.calculator ? ctx.prefill(first) : { value: "", by: "total" as const }) });
  const c = customers.find((x) => x.id === f.customerId);
  const withCalc = !!c?.calculator && c.calculator !== "pending";
  const rates = c ? ratesFor(c.kind, !!c.retainsVat) : ratesFor("general");
  const cents = f.amount.trim() ? pesos(f.amount) : 0;
  const ok = Number.isFinite(cents) && cents > 0;
  const sub = withCalc ? calcOf(c!, f.calc, ctx.rate(c!)).subtotal : !ok ? 0 : subtotalFrom(cents, f.from, rates);
  const m = invoiceMath(sub, rates);
  const pick = (id: string) => { const x = customers.find((k) => k.id === id); setF({ ...f, customerId: id, concept: conceptFor(x, month), from: id === GLOBAL ? "with_vat" : f.from, calc: x?.calculator ? ctx.prefill(x) : f.calc }); };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let id = "";
    act(async () => {
      const r = await api<{ id: string }>("/admin/invoices", { method: "POST", body: { customerId: f.customerId, issuedOn: f.issuedOn, period: month, concept: f.concept, subtotalCents: sub, paidOn: f.paid && c?.paymentMethod !== "PPD" ? f.issuedOn : null } });
      id = r.id;
    }, "Factura guardada: ahora tímbrala en el SAT", () => onSaved(id));
  };
  return (
    <Modal title={`Nueva factura de ${monthName(month)}`} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <span className="tag">¿A quién?</span>
        <div className="chips">
          {customers.map((k) => <button key={k.id} type="button" className={k.id === f.customerId ? "chip on" : "chip"} onClick={() => pick(k.id)}>{k.id === GLOBAL ? "Público en general (global)" : k.name}</button>)}
          <button type="button" className="chip" onClick={onNewCustomer}>+ Otro cliente</button>
        </div>
        {c ? <p className="muted hint">{c.rfc ?? "Sin RFC"} · {c.kind === "moral" ? `retiene ISR 1.25\u00a0%${c.retainsVat ? " y 2/3 del IVA" : " (no IVA)"}` : "no retiene nada"}{missingFor(c).length ? <span className="neg"> · falta {missingFor(c).join(", ")} para timbrar</span> : null}</p> : null}
        {withCalc ? <PlatformCalc autoFocus customer={c!} input={f.calc} onChange={(calc) => setF({ ...f, calc })} rateCents={ctx.rate(c!)} /> : <>
        {c?.calculator === "pending" ? <p className="muted small">Reglas de {c.sourceName ?? c.name} por definir: escribe el subtotal que te pidan.</p> : null}
        <div className="form-row">
          <label><span className="tag">Monto</span><input required autoFocus inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Ese monto es</span>
            <select value={f.from} onChange={(e) => setF({ ...f, from: e.target.value as From })}>{(Object.keys(FROM) as From[]).map((k) => <option key={k} value={k}>{FROM[k]}</option>)}</select>
          </label>
        </div>
        </>}
        {sub && !withCalc ? (
          <div className="tax-lines">
            <Row label="Subtotal" cents={m.subtotal} />
            <Row label="IVA" note={"16\u00a0%"} cents={m.vat} sign="+" />
            {m.isrRet ? <Row label="ISR retenido" note={"1.25\u00a0%"} cents={m.isrRet} sign="−" /> : null}
            {m.vatRet ? <Row label="IVA retenido" note="2/3 del IVA" cents={m.vatRet} sign="−" /> : null}
            <Row label="Total del CFDI" cents={m.total} strong />
          </div>
        ) : null}
        <div className="form-row">
          <label><span className="tag">Fecha de la factura</span><input type="date" required value={f.issuedOn} onChange={(e) => setF({ ...f, issuedOn: e.target.value })} /></label>
          <label><span className="tag">Descripción</span><input value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label>
        </div>
        {c?.paymentMethod === "PPD" ? <p className="muted small">Después de guardar, registra el día y el importe del abono en el detalle de la factura.</p> : <label className="check"><input type="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /><span>Ya está cobrada{f.customerId === GLOBAL ? " (las ventas de mostrador ya se cobraron)" : ""}</span></label>}
        <button type="submit" className="primary" disabled={!sub || !c}>Guardar factura</button>
      </form>
    </Modal>
  );
}

function Copy({ label, value }: { label: string; value: string | null | undefined }) {
  const toast = useToast();
  return (
    <div className="line">
      <span className="muted">{label}</span>
      {value ? <button type="button" className="link num" title="Copiar" onClick={() => navigator.clipboard?.writeText(value).then(() => toast(`Copiado: ${value}`), () => toast(value))}>{value} ⧉</button> : <span className="neg">falta</span>}
    </div>
  );
}

const money2 = (cents: number) => (cents / 100).toFixed(2);

function InvoiceDetail({ inv, data, onClose, onSaved, onVoid, onEditCustomer }: { inv: Invoice; data: MonthData; onClose: () => void; onSaved: () => void; onVoid: () => void; onEditCustomer: (c: Customer) => void }) {
  const act = useAction();
  // Invoices from before the customer list are matched by RFC.
  const c = data.customers.find((x) => x.id === inv.customerId) ?? data.customers.find((x) => !!inv.rfc && x.rfc === inv.rfc);
  const iss = data.issuer;
  const m = mathOf(inv);
  const isGlobal = inv.customerId === GLOBAL;
  const candidates = data.openIncome.filter((e) => e.sourceId === inv.sourceId && e.period === inv.period && e.amountCents >= m.total)
    .sort((a, b) => a.amountCents - b.amountCents);
  const [uuid, setUuid] = useState(inv.uuid ?? "");
  // A TotalPass invoice is corrected from its "Total visitas con comisión", like it was made.
  const tp = c?.calculator === "totalpass";
  const ppd = inv.paymentMethod === "PPD";
  const [payUuid, setPayUuid] = useState(inv.paymentUuid ?? "");
  // An amount with VAT that splits back to the same subtotal (TotalPass's own may differ by a cent).
  const [edit, setEdit] = useState({ amount: String((tp ? Math.round((m.subtotal * 1_160_000) / 1_000_000) : inv.subtotalCents) / 100), issuedOn: inv.issuedOn, concept: inv.concept ?? "" });
  const saveEdit = () => {
    const cents = pesos(edit.amount);
    const amount = { subtotalCents: tp && Number.isFinite(cents) && cents > 0 ? splitWithVat(cents, inv.vatPpm).subtotal : cents };
    patch({ ...amount, issuedOn: edit.issuedOn, concept: edit.concept }, "Factura corregida");
  };
  const [pay, setPay] = useState({ date: candidates[0]?.receivedOn ?? today(), income: candidates[0]?.id ?? (inv.sourceId ? "new" : "none"), amount: ppd ? "" : money2(m.total) });
  const deposit = candidates.find((e) => e.id === pay.income);
  const received = deposit?.amountCents ?? (pay.amount.trim() ? pesos(pay.amount) : 0);
  const recorded = inv.receivedCents ?? null;
  const payment = recorded === null ? null : invoicePayment(m.total, recorded);
  const pendingExcess = !!payment?.excess && m.isrRet + m.vatRet > 0;
  const patch = (body: object, ok: string) => act(() => api(`/admin/invoices/${inv.id}`, { method: "PATCH", body }), ok, onSaved);
  const s = status(inv);
  return (
    <Modal title={`${inv.customer} · ${cap(monthName(inv.period))}`} onClose={onClose}>
      <div className="product-form">
        <p><span className={STATUS_CHIP[s]}>{s}</span>{inv.uuid ? <span className="muted small"> · {inv.uuid}</span> : null}</p>

        {!inv.voidedAt && !inv.uuid ? (
          <details className="more" open={!inv.paidOn}>
            <summary>1. Captúrala en el portal del SAT</summary>
            {c && missingFor(c).length ? <p className="neg small">Falta {missingFor(c).join(", ")} del cliente. <button className="link" onClick={() => onEditCustomer(c)}>Completar</button></p> : null}
            <div className="tax-lines sat-sheet">
              <h3 className="tag">Emisor</h3>
              <Copy label="RFC" value={iss?.rfc} /><Copy label="Régimen" value={iss ? `${iss.regime}` : null} /><Copy label="CP de expedición" value={iss?.zip} />
              <h3 className="tag">Receptor</h3>
              <Copy label="RFC" value={inv.rfc ?? c?.rfc} /><Copy label="Nombre" value={inv.customer} /><Copy label="Régimen" value={c?.regime} />
              <Copy label="Código postal" value={isGlobal ? iss?.zip : c?.zip} /><Copy label="Uso CFDI" value={c?.cfdiUse} />
              {isGlobal ? (<><h3 className="tag">Información global</h3><Copy label="Periodicidad" value="04 Mensual" /><Copy label="Mes" value={inv.period.slice(5)} /><Copy label="Año" value={inv.period.slice(0, 4)} /></>) : null}
              <h3 className="tag">Concepto</h3>
              <Copy label="Clave producto/servicio" value={c?.productKey} /><Copy label="Cantidad" value="1" /><Copy label="Clave de unidad" value={c?.unitKey} />
              <Copy label="Descripción" value={inv.concept} /><Copy label="Valor unitario" value={money2(m.subtotal)} /><Copy label="Objeto de impuesto" value="02 Sí objeto de impuesto" />
              <h3 className="tag">Impuestos del concepto</h3>
              <Copy label="IVA traslado · tasa 0.160000" value={money2(m.vat)} />
              {m.isrRet ? <Copy label="ISR retención · tasa 0.012500" value={money2(m.isrRet)} /> : null}
              {m.vatRet ? <Copy label="IVA retención · tasa 0.106667" value={(m.subtotal * inv.vatRetPpm / 100_000_000).toFixed(6)} /> : null}
              <h3 className="tag">Pago</h3>
              <Copy label="Forma de pago" value={isGlobal ? "01 Efectivo (o la que más se usó)" : METHOD[inv.paymentMethod].form} /><Copy label="Método de pago" value={inv.paymentMethod} />
              {ppd ? <p className="muted small">PPD: se cobra después de timbrar. Cuando paguen, emite el CFDI de pago (complemento) que cite este folio fiscal (CFF 29-A fr. VII).</p> : null}
              <Row label="Total del CFDI" cents={m.total} strong />
            </div>
          </details>
        ) : null}

        {!inv.voidedAt ? (
          <>
            <span className="tag">{inv.uuid ? "Folio fiscal" : "2. Pega el folio fiscal (UUID) que te dio el SAT"}</span>
            <div className="form-row">
              <input value={uuid} placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" onChange={(e) => setUuid(e.target.value)} />
              <button type="button" className="secondary" disabled={uuid.trim().toUpperCase() === (inv.uuid ?? "")} onClick={() => patch({ uuid: uuid || null }, uuid ? "Folio guardado: factura timbrada" : "Folio quitado")}>Guardar folio</button>
            </div>

            {inv.paidOn ? (<>
              <p className="muted">Cobrada el {dayLabel(inv.paidOn)}{inv.incomeEntryId ? " · ligada a Ingresos" : ""}. <button className="link" onClick={() => patch({ paidOn: null }, "Cobro deshecho")}>Deshacer cobro</button></p>
              {payment ? <div className="tax-lines">
                <Row label="Depósito recibido" cents={recorded!} />
                <Row label="Aplicado al CFDI" cents={payment.applied} />
                {payment.balance ? <Row label="Saldo por cobrar" cents={payment.balance} /> : null}
                {payment.excess ? <Row label="Excedente del depósito" cents={payment.excess} strong /> : null}
              </div> : null}
              {pendingExcess ? <>
                <p className="notice">Concilia el excedente con el cliente. Confirma las retenciones cuando tengas el soporte para aplicarlas al cálculo fiscal del mes del cobro.</p>
                <label className="check"><input type="checkbox" checked={!!inv.withholdingsConfirmed} onChange={(e) => patch({ confirmWithholdings: e.target.checked }, "Cálculo fiscal actualizado")} /><span>Retenciones confirmadas para {monthName(inv.paidOn.slice(0, 7), { month: "long" })}</span></label>
              </> : null}
              {ppd && recorded === null ? <div className="form-row">
                <label><span className="tag">Importe real del depósito</span><input inputMode="decimal" placeholder={money2(m.total)} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
                <button type="button" className="secondary" disabled={!Number.isSafeInteger(pesos(pay.amount)) || pesos(pay.amount) < m.total} onClick={() => patch({ paidOn: inv.paidOn, receivedCents: pesos(pay.amount) }, "Depósito guardado")}>Guardar importe</button>
              </div> : null}
              {ppd ? (<>
                <details className="more" open={!inv.paymentUuid}>
                  <summary>CFDI de pago (complemento)</summary>
                  <p className="muted small">Tipo Pago, uso CP01. El plazo ordinario es el día 5 del mes siguiente al cobro.</p>
                  {payment && !payment.balance ? <div className="tax-lines sat-sheet">
                    <Copy label="Folio fiscal del documento relacionado" value={inv.uuid} />
                    <Copy label="Fecha de pago" value={inv.paidOn} />
                    <Copy label="Forma de pago (si fue transferencia)" value="03" />
                    <Copy label="Moneda del pago" value="MXN" />
                    <Copy label="Monto del pago" value={money2(recorded!)} />
                    <Copy label="Número de parcialidad" value="1" />
                    <Copy label="Importe del saldo anterior" value={money2(m.total)} />
                    <Copy label="Importe pagado" value={money2(payment.applied)} />
                    <Copy label="Importe del saldo insoluto" value={money2(payment.balance)} />
                    <Copy label="Total de la cabecera del CFDI" value="0.00" />
                  </div> : payment ? <p className="notice">Revisa el saldo antes de emitir el complemento.</p> : <p className="notice">Captura el importe del depósito para preparar el complemento.</p>}
                </details>
                <div className="form-row">
                  <input value={payUuid} placeholder="Folio fiscal del CFDI de pago" onChange={(e) => setPayUuid(e.target.value)} />
                  <button type="button" className="secondary" disabled={payUuid.trim().toUpperCase() === (inv.paymentUuid ?? "")} onClick={() => patch({ paymentUuid: payUuid || null }, payUuid ? "Complemento de pago guardado" : "Folio quitado")}>Guardar folio</button>
                </div>
              </>) : null}
            </>) : (
              <>
                <span className="tag">3. Cuando te paguen</span>
                <div className="form-row">
                  <label><span className="tag">Día del depósito</span><input type="date" value={pay.date} readOnly={!!deposit?.receivedOn} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></label>
                  {inv.sourceId ? (
                    <label><span className="tag">En Ingresos</span>
                      <select value={pay.income} onChange={(e) => setPay({ ...pay, income: e.target.value, date: candidates.find((entry) => entry.id === e.target.value)?.receivedOn ?? pay.date })}>
                        {candidates.map((e) => <option key={e.id} value={e.id}>Ya está: {mxn(e.amountCents)} de {cap(monthName(e.period, { month: "long" }))}{e.receivedOn ? `, ${dayLabel(e.receivedOn)}` : ""}</option>)}
                        <option value="new">Agregar el depósito a Ingresos</option>
                        <option value="none">No tocar Ingresos</option>
                      </select>
                    </label>
                  ) : null}
                </div>
                <label><span className="tag">Importe real del depósito</span><input inputMode="decimal" readOnly={!!deposit} placeholder={money2(m.total)} value={deposit ? money2(deposit.amountCents) : pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
                <div className="tax-lines">
                  <Row label="Total del CFDI" cents={m.total} />
                  {received > m.total ? <Row label="Excedente del depósito" cents={invoicePayment(m.total, received).excess} strong /> : null}
                </div>
                {received > 0 && received < m.total ? <p className="notice">El depósito debe cubrir el total para registrar la factura como cobrada.</p> : null}
                {ppd ? <p className="muted small">Es PPD: al registrar el cobro falta emitir su CFDI de pago (complemento).</p> : null}
                <button type="button" className="primary" disabled={!pay.date || !Number.isSafeInteger(received) || received < m.total}
                  onClick={() => patch({ paidOn: pay.date, ...(deposit ? { incomeEntryId: deposit.id } : { receivedCents: received, createIncome: pay.income === "new" }) }, "Cobro registrado")}>Registrar cobro</button>
              </>
            )}

            {!inv.uuid ? (
              <details className="more">
                <summary>Corregir antes de timbrar</summary>
                <div className="product-form">
                  <div className="form-row">
                    {tp ? null : <label><span className="tag">Subtotal</span><input inputMode="decimal" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} /></label>}
                    <label><span className="tag">Fecha</span><input type="date" value={edit.issuedOn} onChange={(e) => setEdit({ ...edit, issuedOn: e.target.value })} /></label>
                  </div>
                  {tp ? <PlatformCalc customer={c!} input={{ value: edit.amount, by: "total" }} onChange={(v) => setEdit({ ...edit, amount: v.value })} rateCents={null} /> : null}
                  <label><span className="tag">Descripción</span><input value={edit.concept} onChange={(e) => setEdit({ ...edit, concept: e.target.value })} /></label>
                  <label><span className="tag">Método de pago</span>
                    <select value={inv.paymentMethod} onChange={(e) => patch({ paymentMethod: e.target.value }, `Ahora es ${e.target.value}`)}>{(Object.keys(METHOD) as PaymentMethod[]).map((k) => <option key={k} value={k}>{METHOD[k].method}</option>)}</select>
                  </label>
                  {inv.kind === "moral" && !tp ? <VatToggle value={inv.vatRetPpm > 0} onChange={(v) => patch({ retainsVat: v }, v ? "Ahora retiene IVA" : "Ya no retiene IVA")} /> : null}
                  <button type="button" className="primary" onClick={saveEdit}>Guardar cambios</button>
                </div>
              </details>
            ) : null}
            <button type="button" className="link neg" onClick={onVoid}>Cancelar factura</button>
          </>
        ) : <p className="muted">Cancelada. Si también la cancelaste en el SAT, no hay nada más que hacer.</p>}
      </div>
    </Modal>
  );
}

function CustomerForm({ customer, platforms, onClose, onSaved }: { customer?: Customer; platforms: Platform[]; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ name: customer?.name ?? "", rfc: customer?.rfc ?? "", kind: customer?.kind ?? ("moral" as InvoiceKind), retainsVat: !!customer?.retainsVat, regime: customer?.regime ?? "", zip: customer?.zip ?? "",
    cfdiUse: customer?.cfdiUse ?? "G03", productKey: customer?.productKey ?? "91101504", unitKey: customer?.unitKey ?? "E48", concept: customer?.concept ?? "SLOU-{mes}", sourceId: customer?.sourceId ?? "", calculator: customer?.calculator ?? "", paymentMethod: customer?.paymentMethod ?? ("PUE" as PaymentMethod), active: customer ? !!customer.active : true });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api(customer ? `/admin/invoices/customers/${customer.id}` : "/admin/invoices/customers", { method: customer ? "PATCH" : "POST", body: f }), customer ? "Cliente actualizado" : "Cliente agregado", onSaved);
  };
  return (
    <Modal title={customer ? customer.name : "Nuevo cliente fiscal"} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <p className="muted hint">Copia los datos de su constancia de situación fiscal. Se usan en cada factura.</p>
        <div className="form-row">
          <label><span className="tag">Razón social</span><input required autoFocus={!customer} value={f.name} onChange={set("name")} /></label>
          <label><span className="tag">RFC</span><input value={f.rfc} autoCapitalize="characters" onChange={set("rfc")} /></label>
        </div>
        <div className="seg kind" role="radiogroup" aria-label="Tipo de cliente">
          {(Object.keys(KIND) as InvoiceKind[]).map((k) => <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}
        </div>
        {f.kind === "moral" ? <VatToggle value={f.retainsVat} onChange={(retainsVat) => setF({ ...f, retainsVat })} /> : null}
        <div className="form-row">
          <label><span className="tag">Régimen fiscal</span><input placeholder="601" value={f.regime} onChange={set("regime")} /></label>
          <label><span className="tag">Código postal</span><input inputMode="numeric" placeholder="00000" value={f.zip} onChange={set("zip")} /></label>
          <label><span className="tag">Uso CFDI</span><input placeholder="G03" value={f.cfdiUse} onChange={set("cfdiUse")} /></label>
        </div>
        <div className="form-row">
          <label><span className="tag">Clave producto/servicio</span><input value={f.productKey} onChange={set("productKey")} /></label>
          <label><span className="tag">Clave de unidad</span><input value={f.unitKey} onChange={set("unitKey")} /></label>
        </div>
        <label><span className="tag">Descripción de cada mes <span className="muted">({"{mes}"} pone el mes)</span></span><input value={f.concept} onChange={set("concept")} /></label>
        <div className="form-row">
          <label><span className="tag">Calculadora</span>
            <select value={f.calculator} onChange={set("calculator")}><option value="">Ninguna: monto libre</option>{CALC_ORDER.map((k) => <option key={k} value={k}>{CALC[k]}</option>)}</select>
          </label>
          <label><span className="tag">Método de pago</span>
            <select value={f.paymentMethod} onChange={set("paymentMethod")}>{(Object.keys(METHOD) as PaymentMethod[]).map((k) => <option key={k} value={k}>{METHOD[k].method}</option>)}</select>
          </label>
        </div>
        <label><span className="tag">Plataforma o ingreso al que pertenece</span>
          <select value={f.sourceId} onChange={set("sourceId")}>
            <option value="">Ninguna</option>
            {platforms.filter((p) => p.sourceId).map((p) => <option key={p.key} value={p.sourceId!}>{p.name}</option>)}
          </select>
        </label>
        {customer ? <label className="toggle"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activo (sale al hacer una factura)</label> : null}
        <button type="submit" className="primary">Guardar</button>
      </form>
    </Modal>
  );
}

function IssuerForm({ issuer, onClose, onSaved }: { issuer: Issuer | null; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState<Issuer>(issuer ?? { name: "", rfc: "", regime: "626", zip: "" });
  return (
    <Modal title="Tus datos fiscales" onClose={onClose}>
      <form className="product-form" onSubmit={(e) => { e.preventDefault(); act(() => api("/admin/invoices/issuer", { method: "PUT", body: f }), "Datos guardados", onSaved); }}>
        <p className="muted hint">Quien emite las facturas. 626 = Régimen Simplificado de Confianza.</p>
        <label><span className="tag">Nombre</span><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="form-row">
          <label><span className="tag">RFC</span><input required value={f.rfc} onChange={(e) => setF({ ...f, rfc: e.target.value })} /></label>
          <label><span className="tag">Régimen</span><input required value={f.regime} onChange={(e) => setF({ ...f, regime: e.target.value })} /></label>
          <label><span className="tag">CP</span><input required inputMode="numeric" value={f.zip} onChange={(e) => setF({ ...f, zip: e.target.value })} /></label>
        </div>
        <button type="submit" className="primary">Guardar</button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Platforms

function platformStatus(p: Platform): { label: string; tone: "ok" | "warn" | "neg" | "idle" } {
  const collected = p.collectedCents ?? p.incomeCents;
  const openInv = p.openInvoiceCents ?? 0;
  const expected = p.expectedCents ?? 0;
  const activity = p.perClass ? (p.classes ?? 0) : p.visits;
  if (!activity && !collected && !openInv) return { label: "Sin actividad", tone: "idle" };
  if (p.reportedVisits != null && p.reportedVisits !== p.visits) return { label: "Revisar visitas", tone: "neg" };
  if (expected > 0 && collected > 0 && collected < expected - 100) return { label: "Cobro menor", tone: "neg" };
  if (collected > 0) return { label: "Cobrado", tone: "ok" };
  if (openInv > 0) return { label: "Facturado", tone: "warn" };
  if (expected > 0 || activity > 0) return { label: "Por cobrar", tone: "warn" };
  return { label: "Sin actividad", tone: "idle" };
}

export function Platforms({ month }: { month: string }) {
  const { data, error, reload } = useLoad<{ platforms: Platform[]; withoutPayment: number; sync?: Record<string, SyncStatus> }>(`/admin/finance/platforms?month=${month}`);
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;

  const totalExpected = data.platforms.reduce((n, p) => n + (p.expectedCents ?? 0), 0);
  const totalCollected = data.platforms.reduce((n, p) => n + (p.collectedCents ?? p.incomeCents), 0);
  const totalInvoiced = data.platforms.reduce((n, p) => n + (p.openInvoiceCents ?? 0), 0);
  const totalPending = Math.max(0, totalExpected - totalCollected);
  const totalVisits = data.platforms.reduce((n, p) => n + (p.perClass ? 0 : p.visits), 0);
  const totalClasses = data.platforms.reduce((n, p) => n + (p.perClass ? (p.classes ?? 0) : 0), 0);
  const totalNoShows = data.platforms.reduce((n, p) => n + p.noShows, 0);
  const activePlatforms = data.platforms.filter((p) => (p.perClass ? (p.classes ?? 0) : p.visits) > 0 || (p.collectedCents ?? p.incomeCents) > 0 || (p.openInvoiceCents ?? 0) > 0).length;
  const selected = open ? data.platforms.find((x) => x.key === open) ?? null : null;

  return (
    <>
      <div className="platform-actions">
        <button type="button" className="primary platform-upload-btn" onClick={() => setLoading(true)}><Upload className="btn-icon" aria-hidden />Cargar check-ins</button>
        <a className="button" href={`/admin/finanzas/ingresos?mes=${month}`}>Ver en Ingresos<ArrowUpRight className="btn-icon" aria-hidden /></a>
      </div>

      <div className="kpis">
        <div className="kpi feature">
          <span className="tag">Total esperado</span>
          <strong>{mxn(totalExpected)}</strong>
          <span className="muted">
            {[totalVisits ? `${totalVisits} ${totalVisits === 1 ? "visita" : "visitas"}` : null, totalClasses ? `${totalClasses} ${totalClasses === 1 ? "clase" : "clases"}` : null].filter(Boolean).join(" · ") || "Sin actividad en el mes"}
          </span>
        </div>
        <div className="kpi">
          <span className="tag">Cobrado del mes</span>
          <strong>{mxn(totalCollected)}</strong>
          <span className="muted">
            {totalPending > 0 ? (totalInvoiced > 0 ? `Faltan ${mxn(totalPending)} (${mxn(totalInvoiced)} facturado)` : `Faltan ${mxn(totalPending)} por cobrar`) : totalExpected > 0 ? "Al corriente" : "Sin cobros registrados"}
          </span>
        </div>
        <div className="kpi">
          <span className="tag">Actividad</span>
          <strong>{activePlatforms} {activePlatforms === 1 ? "plataforma" : "plataformas"}</strong>
          <span className="muted">{totalNoShows ? `${totalNoShows} no llegaron en el mes` : "Asistencias y convenios del mes"}</span>
        </div>
      </div>

      {data.withoutPayment ? <p className="notice">{data.withoutPayment} asistencias de Fitune de este mes no traen la forma de pago. Vuelve a importar «Últimas asistencias» en Seguimiento → Importar de Fitune para saber de qué plataforma son.</p> : null}

      <div className="platform-grid">
        {data.platforms.map((p) => {
          const st = platformStatus(p);
          const collected = p.collectedCents ?? p.incomeCents;
          const openInv = p.openInvoiceCents ?? 0;
          const isOpen = open === p.key;
          const rateNote = p.perClass
            ? (p.classRateCents ? `${mxn(p.classRateCents)} por clase` : null)
            : p.visitNetCents ? `Tarifa neta ${mxn(p.visitNetCents)}`
              : p.visitRateCents ? `${mxn(p.visitRateCents)} por visita` : null;
          const hasCapDiff = !p.perClass && p.paidVisits != null && p.paidVisits !== p.visits;
          return (
            <button key={p.key} type="button" className={`panel platform-card${isOpen ? " is-open" : ""}`} onClick={() => setOpen(isOpen ? null : p.key)} aria-expanded={isOpen}>
              <div className="platform-head">
                <span className="platform-name">{p.name}</span>
                <span className={`platform-badge ${st.tone}`}>{st.label}</span>
              </div>
              <div className="platform-metric">
                <strong>
                  {p.perClass ? `${p.classes ?? 0} ${(p.classes ?? 0) === 1 ? "clase" : "clases"}` : `${p.visits} ${p.visits === 1 ? "visita" : "visitas"}`}
                </strong>
                <span className="muted small">
                  {p.perClass
                    ? "Convenio por clase impartida"
                    : `${p.clients} ${p.clients === 1 ? "clienta" : "clientas"}${p.noShows ? ` · ${p.noShows} no llegaron` : ""}${hasCapDiff ? ` · ${p.paidVisits} pagables` : ""}`}
                </span>
              </div>
              <div className="platform-money">
                <div>
                  <span className="tag">Esperado</span>
                  <strong>{p.expectedCents != null ? mxn(p.expectedCents) : "Sin tarifa"}</strong>
                  {rateNote ? <span className="muted small">{rateNote}</span> : null}
                </div>
                <div>
                  <span className="tag">{collected > 0 ? "Cobrado" : openInv > 0 ? "Facturado" : "Cobrado"}</span>
                  <strong className={p.expectedCents != null && collected > 0 && collected < p.expectedCents - 100 ? "neg" : ""}>
                    {collected > 0 ? mxn(collected) : openInv > 0 ? mxn(openInv) : "Sin registrar"}
                  </strong>
                  {p.perVisitCents ? <span className="muted small">{mxn(p.perVisitCents)} {p.perClass ? "por clase" : "por visita"}</span> : null}
                </div>
              </div>
              {p.reportedVisits != null && p.reportedVisits !== p.visits ? <p className="platform-alert">La plataforma reportó {p.reportedVisits} visitas</p> : null}
              {p.unconfirmed ? <p className="platform-alert">{p.unconfirmed} {p.unconfirmed === 1 ? "asistencia sin validar" : "asistencias sin validar"} en su reporte</p> : null}
              <div className="platform-foot">
                <span>{isOpen ? "Ocultar detalle" : p.perClass ? "Ver detalle" : "Ver clientas y detalle"}</span>
                <ChevronDown className="platform-chevron" aria-hidden />
              </div>
            </button>
          );
        })}
      </div>

      {selected ? (() => {
        const maxVisits = Math.max(1, ...selected.people.map((x) => x.visits));
        return (
          <section className="panel platform-detail">
            <div className="platform-detail-head">
              <div>
                <h2>Clientas de {selected.name} en {monthName(month, { month: "long" })}</h2>
                {selected.checkins != null ? (
                  <p className="muted small">
                    {selected.name} validó {selected.checkins} check-ins este mes
                    {selected.unmatched?.length ? `; ${selected.unmatched.length} sin reserva en SLOU (cuentan como visita pagada)` : "; todos ligados a una clienta"}.
                    {selected.unconfirmed ? ` ${selected.unconfirmed} asistencias en SLOU con ${selected.name} no aparecen en su reporte esos días: revisa si es la misma persona con otro nombre.` : ""}
                  </p>
                ) : (
                  <p className="muted small">
                    {selected.perClass ? "Convenio por clase impartida: el total esperado sale de las clases registradas en el mes." : `Sin check-ins cargados de ${selected.name}: las visitas salen de las asistencias de Fitune y de SLOU.`}
                  </p>
                )}
              </div>
              <button type="button" className="icon-btn" aria-label="Cerrar detalle" onClick={() => setOpen(null)}><X aria-hidden /></button>
            </div>
            {selected.people.length === 0 ? <p className="muted">Nadie tomó clase con {selected.name} este mes.</p> : (
              <ul className="platform-people">
                {selected.people.map((x) => (
                  <li key={x.id}>
                    <span className="platform-person-name">{x.name}</span>
                    <span className="platform-person-bar" aria-hidden><span style={{ width: `${Math.round((x.visits / maxVisits) * 100)}%` }} /></span>
                    <strong className="num">{x.visits} {x.visits === 1 ? "clase" : "clases"}</strong>
                  </li>
                ))}
              </ul>
            )}
            {selected.unmatched?.length ? (
              <div className="platform-unmatched">
                <h3>Check-ins sin reserva en SLOU</h3>
                <ul className="changes">{selected.unmatched.map((x, i) => <li key={i}><strong>{x.name ?? "Sin nombre"}</strong> · {dayLabel(x.date)}</li>)}</ul>
              </div>
            ) : null}
          </section>
        );
      })() : null}

      <section className="panel platform-sync">
        <div className="platform-sync-head">
          <div>
            <h2>Sincronización con portales</h2>
            <p className="muted small">La extensión trae los check-ins validados cada noche. Si falta un rango, puedes pegarlos manualmente aquí.</p>
          </div>
          <button type="button" className="secondary" onClick={() => setLoading(true)}><Upload className="btn-icon" aria-hidden />Cargar check-ins de una plataforma</button>
        </div>
        <SyncLine sync={data.sync ?? {}} />
      </section>

      {loading ? <CheckinsForm month={month} onClose={() => setLoading(false)} onSaved={reload} /> : null}
    </>
  );
}


// The extension's nightly sync of each portal (last 7 days): when each platform
// was last brought and whether the last attempt failed.
interface SyncStatus { at: string; okAt: string | null; from?: string; to?: string; rows: number | null; error: string | null }
const SYNC_ERRORS: Record<string, string> = {
  not_logged_in: "la sesión del portal está cerrada en Chrome",
  empty_report: "el portal respondió vacío",
};
const stamp = (iso: string) => new Date(iso).toLocaleString("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function SyncLine({ sync }: { sync: Record<string, SyncStatus> }) {
  return (
    <ul className="sync-list">
      {CHECKIN_PLATFORMS.map(([key, name]) => {
        const s = sync[key];
        const tone = !s ? "idle" : s.error ? "neg" : s.okAt ? "ok" : "warn";
        const Icon = tone === "ok" ? CheckCircle2 : tone === "neg" ? AlertCircle : Clock;
        return (
          <li key={key} className="sync-row">
            <span className={`sync-icon ${tone}`} aria-hidden><Icon /></span>
            <div className="sync-body">
              <strong>{name}</strong>
              {!s ? <span className="muted small">Sin actualización automática todavía</span> : (
                <>
                  <span className="muted small">
                    {s.okAt ? `Actualizado ${stamp(s.okAt)}` : "Nunca actualizado"}
                    {!s.error && s.rows != null ? ` · ${s.rows} check-ins (${dayLabel(s.from!)} al ${dayLabel(s.to!)})` : ""}
                  </span>
                  {s.error ? <span className="small neg">Falló {stamp(s.at)}: {SYNC_ERRORS[s.error] ?? s.error}</span> : null}
                </>
              )}
            </div>
            <span className={`platform-badge ${tone}`}>{tone === "ok" ? "Al día" : tone === "neg" ? "Con error" : "Pendiente"}</span>
          </li>
        );
      })}
    </ul>
  );
}

// Pastes a platform's check-in report; the server matches each line to the
// visit of that day and person, which then counts as attended with the platform.
const CHECKIN_PLATFORMS = [["fitpass", "Fitpass"], ["totalpass", "TotalPass"], ["wellhub", "Wellhub"]] as const;
interface CheckinResult { checkins: number; matched: number; changed: number; unmatched: { date: string; time: string | null; name: string | null }[] }

function CheckinsForm({ month, onClose, onSaved }: { month: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const [f, setF] = useState({ platform: "fitpass", from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}`, text: "" });
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<CheckinResult>("/admin/finance/platform-checkins", { method: "POST", body: f });
      setResult(r);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "No se pudo cargar", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Cargar check-ins de una plataforma" onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        <p className="muted">Copia del portal de la plataforma los check-ins validados del periodo, uno por línea: fecha, hora y nombre (por ejemplo «08/11/2026 08:53 Diana Ruiz»). De Wellhub, que no da nombres, basta la fecha y cuántos llegaron («2026-11-08 2»). Lo que cargues reemplaza lo cargado antes para esa plataforma y esas fechas.</p>
        <label><span className="tag">Plataforma</span>
          <select value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })}>
            {CHECKIN_PLATFORMS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select>
        </label>
        <div className="form-row">
          <label><span className="tag">Desde</span><input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} required /></label>
          <label><span className="tag">Hasta</span><input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} required /></label>
        </div>
        <label><span className="tag">Check-ins</span><textarea rows={8} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} required /></label>
        {result ? (
          <div className="notice">
            <p><strong>{result.checkins} check-ins cargados.</strong> {result.matched} ligados a una clienta ({result.changed} se corrigieron a «asistió» con la plataforma); {result.unmatched.length} sin reserva en SLOU.</p>
            {result.unmatched.length ? <ul className="changes">{result.unmatched.map((x, i) => <li key={i}>{dayLabel(x.date)} {x.time ?? ""} · {x.name ?? "Sin nombre"}</li>)}</ul> : null}
          </div>
        ) : null}
        <button type="submit" className="primary" disabled={busy}>{busy ? "Cargando…" : "Cargar"}</button>
      </form>
    </Modal>
  );
}
