import { useState } from "react";
import { api, mxn, pesos } from "./api";
import { dayLabel, defaultDay, monthName, useAction, useLoad, useVoid } from "./Finance";
import { invoiceMath, monthTaxes, pct, ratesFor, RESICO_BRACKETS, resicoRate, splitWithVat, subtotalFrom, type InvoiceKind } from "../worker/tax";
import { Loading, Modal, useToast } from "./ui";

// Finanzas → Facturas: the month's taxes (RESICO, on what was collected), the
// invoices with their path (por timbrar → timbrada → cobrada), the customers'
// fiscal data, and a calculator. The CFDI itself is stamped in the SAT portal:
// each invoice gives the fields to copy there and takes back its folio fiscal.

interface Invoice { id: string; issuedOn: string; period: string; customerId: string | null; incomeEntryId: string | null; customer: string; rfc: string | null; kind: InvoiceKind; vatCents: number | null; vatPpm: number; isrRetPpm: number; vatRetPpm: number; sourceId: string | null; source: string | null; concept: string | null; subtotalCents: number; uuid: string | null; paidOn: string | null; voidedAt: string | null }
interface Platform { key: string; name: string; sourceId: string | null; visits: number; noShows: number; clients: number; incomeCents: number; reportedVisits: number | null; visitRateCents: number | null; expectedCents: number | null; perVisitCents: number | null; people: { id: string; name: string; visits: number }[] }

const KIND: Record<InvoiceKind, string> = { moral: "Empresa (retiene)", general: "Persona o público" };
const FROM = { subtotal: "Subtotal (sin IVA)", deposit: "Lo que depositaron", with_vat: "Precio con IVA incluido" } as const;
type From = keyof typeof FROM;
// What each customer hands over to invoice from (tax_customers.amount_basis).
const SIM_FROM = { ...FROM, totalpass: "Total visitas con comisión (TotalPass)" } as const;
type SimFrom = keyof typeof SIM_FROM;
const withholdings = (c: { kind: InvoiceKind; retainsVat: number | boolean }) =>
  c.kind === "moral" ? `retiene ISR 1.25\u00a0%${c.retainsVat ? " y 2/3 del IVA" : ", no IVA"}` : "no retiene nada";
// Fitpass (and Wellhub, until seen otherwise) withhold VAT too; TotalPass and Koltin only the ISR.
const retainsVatByDefault = (name: string) => /fitpass|wellhub/i.test(name);
const stored = (i: Invoice) => ({ vat: i.vatPpm, isrRet: i.isrRetPpm, vatRet: i.vatRetPpm });
const mathOf = (i: Invoice) => invoiceMath(i.subtotalCents, stored(i), i.vatCents);

// TotalPass pays from its own calculator: it emails "Total visitas con comisión"
// (the amount with VAT) and splits it its way (splitWithVat). The invoice takes
// its subtotal from there, but the SAT portal works the VAT out itself (subtotal
// × 16 %), so the stamped CFDI can be a cent below TotalPass's figure; the
// invoice keeps the CFDI's numbers (seen on CFDI 6DF6101B, 5-nov-2026).
const pesos2 = (cents: number) => (cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function TotalPassCalc({ amount, onChange, autoFocus }: { amount: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const gross = amount.trim() ? pesos(amount) : 0;
  const ok = Number.isFinite(gross) && gross > 0;
  const { subtotal, vat } = splitWithVat(ok ? gross : 0);
  const m = invoiceMath(subtotal, ratesFor("moral", false), vat);
  const cfdi = invoiceMath(subtotal, ratesFor("moral", false));
  return (
    <div className="totalpass-calc">
      <label><span className="tag">Total visitas con comisión</span>
        <input required autoFocus={autoFocus} inputMode="decimal" placeholder="$ del correo de TotalPass" value={amount} onChange={(e) => onChange(e.target.value)} />
      </label>
      <p className="muted small">El monto que TotalPass manda por correo cada mes. Ya trae el IVA; abajo, como lo calcula TotalPass.</p>
      {ok ? (
        <div className="tax-lines">
          <h3 className="tag">Resico</h3>
          <div className="line"><span>Subtotal</span><span className="num">{pesos2(m.subtotal)}</span></div>
          <div className="line"><span>IVA</span><span className="num">{pesos2(m.vat)}</span></div>
          <div className="line"><span>Subtotal + IVA</span><span className="num">{pesos2(m.subtotal + m.vat)}</span></div>
          <div className="line"><span>Ret ISR 1.25&nbsp;%</span><span className="num">{pesos2(m.isrRet)}</span></div>
          <div className="line strong"><span>Total a pagar</span><span className="num">{pesos2(m.total)}</span></div>
          {cfdi.total !== m.total ? <p className="muted small">En el CFDI el portal del SAT calcula el IVA: {pesos2(cfdi.vat)} y total {pesos2(cfdi.total)}, {pesos2(Math.abs(m.total - cfdi.total))} {m.total > cfdi.total ? "menos" : "más"} que TotalPass. Así se guarda la factura.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function VatToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <label className="toggle"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> También retiene IVA (10.6667&nbsp;%) <span className="muted small">· Fitpass sí; TotalPass y Koltin no</span></label>;
}

function Row({ label, cents, sign, strong, note }: { label: string; cents: number; sign?: "+" | "−"; strong?: boolean; note?: string }) {
  return (
    <div className={strong ? "line strong" : "line"}>
      <span>{label}{note ? <span className="muted small"> · {note}</span> : null}</span>
      <span className="num">{sign ? `${sign} ` : ""}{mxn(cents)}</span>
    </div>
  );
}

// ---------------------------------------------------------------- Simulator

// The month's VAT on invoiced expenses (rent, power…) is subtracted here too, as in the month's summary.
function Simulator({ customers, platforms, monthIncome, vatCredit }: { customers: Customer[]; platforms: Platform[]; monthIncome: number; vatCredit: number }) {
  // Picking who the invoice is for brings that customer's rules: who withholds
  // what, and how they hand over the amount (Koltin a subtotal, TotalPass its
  // emailed total, the public a price with VAT). "Otro" leaves them all open.
  const [f, setF] = useState<{ customerId: string; amount: string; from: SimFrom; kind: InvoiceKind; retainsVat: boolean; rate: number | "auto" }>({ customerId: "", amount: "", from: "subtotal", kind: "moral", retainsVat: false, rate: "auto" });
  const c = customers.find((x) => x.id === f.customerId);
  const pick = (x?: Customer) => setF({ ...f, customerId: x?.id ?? "", ...(x ? { from: x.amountBasis, kind: x.kind, retainsVat: !!x.retainsVat } : {}) });
  const cents = f.amount.trim() ? pesos(f.amount) : 0;
  const ok = Number.isFinite(cents) && cents > 0;
  const tp = f.from === "totalpass";
  const rates = tp ? ratesFor("moral", false) : ratesFor(f.kind, f.retainsVat);
  const split = tp && ok ? splitWithVat(cents) : null;
  const sub = !ok ? 0 : split ? split.subtotal : subtotalFrom(cents, f.from as From, rates);
  const m = invoiceMath(sub, rates, split?.vat);
  // TotalPass deposits its own figure; the CFDI the SAT portal stamps can be a cent lower.
  const cfdi = invoiceMath(sub, rates);
  // The ISR rate depends on the whole month's income (Finanzas), not this invoice alone.
  const ratePpm = f.rate === "auto" ? resicoRate(monthIncome) : f.rate;
  const t = monthTaxes({ subtotal: sub, vat: m.vat, isrRet: m.isrRet, vatRet: m.vatRet, vatCredit, ratePpm });
  return (
    <section className="panel">
      <h2>Simulador de factura</h2>
      <p className="muted">Elige a quién le facturas y escribe el monto como te lo manda: la calculadora usa sus reglas y te dice cuánto es la factura, cuánto te depositan y cuánto te queda después de impuestos (RESICO).</p>
      <div className="product-form">
        <span className="tag">¿A quién le facturas?</span>
        <div className="chips" role="radiogroup" aria-label="A quién le facturas">
          {customers.map((x) => <button key={x.id} type="button" role="radio" aria-checked={x.id === f.customerId} className={x.id === f.customerId ? "chip on" : "chip"} onClick={() => pick(x)}>{x.id === GLOBAL ? "Público en general" : x.name}</button>)}
          <button type="button" role="radio" aria-checked={!c} className={!c ? "chip on" : "chip"} onClick={() => pick()}>Otro</button>
        </div>
        {c ? <p className="muted hint">{withholdings(c)} · el monto es {SIM_FROM[c.amountBasis].charAt(0).toLowerCase() + SIM_FROM[c.amountBasis].slice(1)}</p> : null}
        {platforms.some((p) => p.incomeCents) ? (
          <div className="chips">
            {platforms.filter((p) => p.incomeCents).map((p) => {
              const x = customers.find((k) => k.sourceId && k.sourceId === p.sourceId);
              return <button key={p.key} type="button" className="chip" onClick={() => setF({ ...f, customerId: x?.id ?? "", amount: String(p.incomeCents / 100), from: "deposit", kind: x?.kind ?? "moral", retainsVat: x ? !!x.retainsVat : retainsVatByDefault(p.name) })}>Depósito de {p.name}: {mxn(p.incomeCents)}</button>;
            })}
          </div>
        ) : null}
        <div className="form-row">
          <label><span className="tag">{tp ? "Total visitas con comisión" : "Monto"}</span><input inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Ese monto es</span>
            <select value={f.from} onChange={(e) => { const from = e.target.value as SimFrom; setF({ ...f, from, ...(from === "totalpass" ? { kind: "moral" as const, retainsVat: false } : {}) }); }}>{(Object.keys(SIM_FROM) as SimFrom[]).map((k) => <option key={k} value={k}>{SIM_FROM[k]}</option>)}</select>
          </label>
        </div>
        {tp || c ? null : <>
        <div className="seg kind" role="radiogroup" aria-label="Tipo de cliente">
          {(Object.keys(KIND) as InvoiceKind[]).map((k) => <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}
        </div>
        {f.kind === "moral" ? <VatToggle value={f.retainsVat} onChange={(v) => setF({ ...f, retainsVat: v })} /> : null}
        </>}
        <label><span className="tag">Tasa de ISR (RESICO)</span>
          <select value={String(f.rate)} onChange={(e) => setF({ ...f, rate: e.target.value === "auto" ? "auto" : Number(e.target.value) })}>
            <option value="auto">Según lo que entró en el mes: {mxn(monthIncome)} → {pct(resicoRate(monthIncome))}</option>
            {RESICO_BRACKETS.map((b) => <option key={b.ppm} value={b.ppm}>{pct(b.ppm)} · hasta {mxn(b.upTo)} al mes</option>)}
          </select>
        </label>
      </div>
      {ok ? (
        <div className="tax-lines">
          <h3 className="tag">La factura</h3>
          <Row label="Subtotal" cents={m.subtotal} />
          <Row label="IVA trasladado" note={pct(160_000)} cents={m.vat} sign="+" />
          {f.kind === "moral" ? <Row label="ISR retenido" note={pct(12_500)} cents={m.isrRet} sign="−" /> : null}
          {m.vatRet ? <Row label="IVA retenido" note={pct(106_667)} cents={m.vatRet} sign="−" /> : null}
          <Row label={f.kind === "moral" ? "Total: lo que te depositan" : "Total: lo que te pagan"} cents={m.total} strong />
          {cfdi.total !== m.total ? <p className="muted small">En el CFDI el portal del SAT calcula el IVA: {mxn(cfdi.vat)} y total {mxn(cfdi.total)}.</p> : null}
          <h3 className="tag">Lo que todavía pagas al SAT</h3>
          <Row label="ISR del mes" note={`${pct(t.rate)} del subtotal${m.isrRet ? `, menos ${mxn(m.isrRet)} ya retenido` : ""}`} cents={t.isrDue} sign="−" />
          {t.isrInFavor ? <p className="muted small">La retención de 1.25&nbsp;% es mayor que tu tasa: {mxn(t.isrInFavor)} quedan a tu favor.</p> : null}
          {vatCredit ? <Row label="IVA de tus gastos del mes" note="renta, luz y demás con factura" cents={vatCredit} sign="−" /> : null}
          <Row label="IVA por pagar" note={[m.vatRet ? "el IVA cobrado menos el retenido" : "el IVA cobrado", vatCredit ? "menos el de tus gastos" : null].filter(Boolean).join(", ")} cents={t.vatDue} sign="−" />
          {t.vatInFavor ? <p className="muted small">El IVA de tus gastos es mayor: {mxn(t.vatInFavor)} quedan a tu favor para los meses siguientes.</p> : null}
          <Row label="Te queda neto" cents={t.net} strong note={`${Math.round((t.net / m.subtotal) * 1000) / 10}\u00a0% del subtotal`} />
          {!vatCredit ? <p className="muted small">Este mes no hay IVA de gastos registrado. Si la renta, la luz o el teléfono traen factura a tu nombre, regístralo en Gastos → + factura y se resta aquí y en el resumen del mes.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- Invoices

interface Customer { id: string; name: string; rfc: string | null; kind: InvoiceKind; retainsVat: number; regime: string | null; zip: string | null; cfdiUse: string | null; productKey: string | null; unitKey: string | null; concept: string | null; sourceId: string | null; amountBasis: SimFrom; active: number }
interface Issuer { name: string; rfc: string; regime: string; zip: string }
interface OpenIncome { id: string; sourceId: string; period: string; receivedOn: string | null; amountCents: number }
interface Taxes { subtotal: number; vat: number; isrRet: number; vatRet: number; count: number; rate: number; isr: number; isrDue: number; isrInFavor: number; vatDue: number; vatInFavor: number; vatCredit: number; vatCreditCount: number; deadline: string }
interface MonthData { month: string; invoices: Invoice[]; customers: Customer[]; issuer: Issuer | null; taxes: Taxes; year: { collectedCents: number; limitCents: number }; counter: { salesCents: number; sales: number; globalCents: number }; openIncome: OpenIncome[] }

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

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setModal({ kind: "new" })}>Nueva factura</button>
      </div>

      <section className="panel">
        <h2>Impuestos de {monthName(month, { month: "long" })}</h2>
        <div className="kpis">
          <div className="kpi feature"><span className="tag">ISR por pagar</span><strong>{mxn(t.isrDue)}</strong><span className="muted">{pct(t.rate)} de {mxn(t.subtotal)}{t.isrRet ? `, menos ${mxn(t.isrRet)} retenido` : ""}</span></div>
          <div className="kpi feature"><span className="tag">IVA por pagar</span><strong>{mxn(t.vatDue)}</strong><span className="muted">{mxn(t.vat)} cobrado{t.vatRet ? ` − ${mxn(t.vatRet)} retenido` : ""}{t.vatCredit ? ` − ${mxn(t.vatCredit)} de gastos` : ""}</span></div>
          <div className="kpi"><span className="tag">Se declara a más tardar</span><strong>{dayLabel(t.deadline)}</strong><span className="muted">{t.count} {t.count === 1 ? "factura cobrada" : "facturas cobradas"} en el mes</span></div>
        </div>
        {t.isrInFavor ? <p className="muted small">Te retuvieron {mxn(t.isrInFavor)} más del ISR que te toca: queda a tu favor.</p> : null}
        {t.vatInFavor ? <p className="muted small">El IVA de tus gastos y el retenido suman {mxn(t.vatInFavor)} más que el IVA cobrado: queda a tu favor para los meses siguientes.</p> : null}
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

      {toStamp || globalMissing ? (
        <div className="notices">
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
                      <td><button className="link" onClick={(e) => { e.stopPropagation(); setModal({ kind: "open", id: i.id }); }}>{i.customer}</button><span className="muted block">{i.concept ?? i.rfc ?? KIND[i.kind]}</span></td>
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
              {missingFor(c).length ? <span className="neg"> · falta {missingFor(c).join(", ")}</span> : null}
            </li>
          ))}
        </ul>
        <div className="head-actions">
          <button onClick={() => setModal({ kind: "customer" })}>Agregar cliente</button>
          <button onClick={() => setModal({ kind: "issuer" })}>Tus datos fiscales</button>
        </div>
      </details>

      <details className="more">
        <summary>Calculadora: ¿cuánto me queda de un pago?</summary>
        <Simulator customers={data.customers.filter((c) => c.active)} platforms={p.data?.platforms ?? []} monthIncome={t.subtotal} vatCredit={t.vatCredit} />
      </details>

      {modal?.kind === "new" ? <NewInvoice month={month} customers={data.customers.filter((c) => c.active)} preset={modal.preset} onClose={() => setModal(null)} onSaved={after} onNewCustomer={() => setModal({ kind: "customer" })} /> : null}
      {open ? <InvoiceDetail inv={open} data={data} onClose={() => setModal(null)} onSaved={() => reload()} onVoid={() => voidRow(`/admin/invoices/${open.id}`, "Factura cancelada", () => { setModal(null); reload(); })} onEditCustomer={(c) => setModal({ kind: "customer", customer: c })} /> : null}
      {modal?.kind === "customer" ? <CustomerForm customer={modal.customer} platforms={p.data?.platforms ?? []} onClose={() => setModal(null)} onSaved={() => after()} /> : null}
      {modal?.kind === "issuer" ? <IssuerForm issuer={data.issuer} onClose={() => setModal(null)} onSaved={() => after()} /> : null}
    </>
  );
}

const missingFor = (c: Customer) => [!c.rfc && "RFC", !c.regime && "régimen", !c.zip && c.id !== GLOBAL && "CP", !c.cfdiUse && "uso CFDI"].filter(Boolean) as string[];

interface NewPreset { customerId: string; amount: string; from: From; paid: boolean }

function NewInvoice({ month, customers, preset, onClose, onSaved, onNewCustomer }: { month: string; customers: Customer[]; preset?: Partial<NewPreset>; onClose: () => void; onSaved: (id: string) => void; onNewCustomer: () => void }) {
  const act = useAction();
  const first = customers.find((c) => c.id === preset?.customerId) ?? customers.find((c) => c.id !== GLOBAL);
  const [f, setF] = useState({ customerId: first?.id ?? "", amount: preset?.amount ?? "", from: preset?.from ?? (first && first.amountBasis !== "totalpass" ? first.amountBasis : "subtotal") as From, issuedOn: defaultDay(month), concept: conceptFor(first, month), paid: preset?.paid ?? false });
  const c = customers.find((x) => x.id === f.customerId);
  const tp = c?.amountBasis === "totalpass";
  const rates = c ? ratesFor(c.kind, !!c.retainsVat) : ratesFor("general");
  const cents = f.amount.trim() ? pesos(f.amount) : 0;
  const ok = Number.isFinite(cents) && cents > 0;
  const split = tp && ok ? splitWithVat(cents, rates.vat) : null;
  const sub = !ok ? 0 : split ? split.subtotal : subtotalFrom(cents, f.from, rates);
  const m = invoiceMath(sub, rates);
  const pick = (id: string) => { const x = customers.find((k) => k.id === id); setF({ ...f, customerId: id, concept: conceptFor(x, month), from: x && x.amountBasis !== "totalpass" ? x.amountBasis : f.from }); };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    let id = "";
    act(async () => {
      const r = await api<{ id: string }>("/admin/invoices", { method: "POST", body: { customerId: f.customerId, issuedOn: f.issuedOn, period: month, concept: f.concept, subtotalCents: sub, paidOn: f.paid ? f.issuedOn : null } });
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
        {tp ? <TotalPassCalc autoFocus amount={f.amount} onChange={(amount) => setF({ ...f, amount })} /> : <>
        <div className="form-row">
          <label><span className="tag">Monto</span><input required autoFocus inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Ese monto es</span>
            <select value={f.from} onChange={(e) => setF({ ...f, from: e.target.value as From })}>{(Object.keys(FROM) as From[]).map((k) => <option key={k} value={k}>{FROM[k]}</option>)}</select>
          </label>
        </div>
        </>}
        {sub && !tp ? (
          <div className="tax-lines">
            <Row label="Subtotal" cents={m.subtotal} />
            <Row label="IVA" note={"16\u00a0%"} cents={m.vat} sign="+" />
            {m.isrRet ? <Row label="ISR retenido" note={"1.25\u00a0%"} cents={m.isrRet} sign="−" /> : null}
            {m.vatRet ? <Row label="IVA retenido" note="2/3 del IVA" cents={m.vatRet} sign="−" /> : null}
            <Row label={m.isrRet ? "Total: lo que te depositan" : "Total"} cents={m.total} strong />
          </div>
        ) : null}
        <div className="form-row">
          <label><span className="tag">Fecha de la factura</span><input type="date" required value={f.issuedOn} onChange={(e) => setF({ ...f, issuedOn: e.target.value })} /></label>
          <label><span className="tag">Descripción</span><input value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /><span>Ya está cobrada{f.customerId === GLOBAL ? " (las ventas de mostrador ya se cobraron)" : ""}</span></label>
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
  const candidates = data.openIncome.filter((e) => e.sourceId === inv.sourceId).sort((a, b) => Math.abs(a.amountCents - m.total) - Math.abs(b.amountCents - m.total));
  const [uuid, setUuid] = useState(inv.uuid ?? "");
  // A TotalPass invoice is corrected from its "Total visitas con comisión", like it was made.
  const tp = c?.amountBasis === "totalpass";
  // An amount with VAT that splits back to the same subtotal (TotalPass's own may differ by a cent).
  const [edit, setEdit] = useState({ amount: String((tp ? Math.round((m.subtotal * 1_160_000) / 1_000_000) : inv.subtotalCents) / 100), issuedOn: inv.issuedOn, concept: inv.concept ?? "" });
  const saveEdit = () => {
    const cents = pesos(edit.amount);
    const amount = { subtotalCents: tp && Number.isFinite(cents) && cents > 0 ? splitWithVat(cents, inv.vatPpm).subtotal : cents };
    patch({ ...amount, issuedOn: edit.issuedOn, concept: edit.concept }, "Factura corregida");
  };
  const [pay, setPay] = useState({ date: today(), income: candidates[0]?.id ?? (inv.sourceId ? "new" : "none") });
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
              {m.vatRet ? <Copy label="IVA retención · tasa 0.106667" value={money2(m.vatRet)} /> : null}
              <h3 className="tag">Pago</h3>
              <Copy label="Forma de pago" value={isGlobal ? "01 Efectivo (o la que más se usó)" : "03 Transferencia electrónica"} /><Copy label="Método de pago" value="PUE Pago en una sola exhibición" />
              <Row label="Total del CFDI" cents={m.total} strong />
            </div>
          </details>
        ) : null}

        {!inv.voidedAt ? (
          <>
            <span className="tag">{inv.uuid ? "Folio fiscal" : "2. Pega el folio fiscal (UUID) que te dio el SAT"}</span>
            <div className="form-row">
              <input value={uuid} placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" onChange={(e) => setUuid(e.target.value)} />
              <button type="button" disabled={uuid.trim().toUpperCase() === (inv.uuid ?? "")} onClick={() => patch({ uuid: uuid || null }, uuid ? "Folio guardado: factura timbrada" : "Folio quitado")}>Guardar folio</button>
            </div>

            {inv.paidOn ? (
              <p className="muted">Cobrada el {dayLabel(inv.paidOn)}{inv.incomeEntryId ? " · ligada a Ingresos" : ""}. <button className="link" onClick={() => patch({ paidOn: null }, "Cobro deshecho")}>Deshacer cobro</button></p>
            ) : (
              <>
                <span className="tag">3. Cuando te paguen</span>
                <div className="form-row">
                  <label><span className="tag">Día del depósito</span><input type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></label>
                  {inv.sourceId ? (
                    <label><span className="tag">En Ingresos</span>
                      <select value={pay.income} onChange={(e) => setPay({ ...pay, income: e.target.value })}>
                        {candidates.map((e) => <option key={e.id} value={e.id}>Ya está: {mxn(e.amountCents)} de {cap(monthName(e.period, { month: "long" }))}{e.receivedOn ? `, ${dayLabel(e.receivedOn)}` : ""}</option>)}
                        <option value="new">Agregar {mxn(m.total)} a Ingresos</option>
                        <option value="none">No tocar Ingresos</option>
                      </select>
                    </label>
                  ) : null}
                </div>
                <button type="button" className="primary" onClick={() => patch({ paidOn: pay.date, ...(pay.income === "new" ? { createIncome: true } : pay.income !== "none" ? { incomeEntryId: pay.income } : {}) }, "Cobro registrado")}>Registrar cobro</button>
              </>
            )}

            {!inv.uuid ? (
              <details className="more">
                <summary>Corregir antes de timbrar</summary>
                <div className="form-row">
                  {tp ? null : <label><span className="tag">Subtotal</span><input inputMode="decimal" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} /></label>}
                  <label><span className="tag">Fecha</span><input type="date" value={edit.issuedOn} onChange={(e) => setEdit({ ...edit, issuedOn: e.target.value })} /></label>
                </div>
                {tp ? <TotalPassCalc amount={edit.amount} onChange={(amount) => setEdit({ ...edit, amount })} /> : null}
                <label><span className="tag">Descripción</span><input value={edit.concept} onChange={(e) => setEdit({ ...edit, concept: e.target.value })} /></label>
                {inv.kind === "moral" && !tp ? <VatToggle value={inv.vatRetPpm > 0} onChange={(v) => patch({ retainsVat: v }, v ? "Ahora retiene IVA" : "Ya no retiene IVA")} /> : null}
                <button type="button" onClick={saveEdit}>Guardar cambios</button>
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
    cfdiUse: customer?.cfdiUse ?? "G03", productKey: customer?.productKey ?? "91101504", unitKey: customer?.unitKey ?? "E48", concept: customer?.concept ?? "SLOU-{mes}", sourceId: customer?.sourceId ?? "", amountBasis: customer?.amountBasis ?? ("subtotal" as SimFrom), active: customer ? !!customer.active : true });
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
        {f.kind === "moral" ? <label className="toggle"><input type="checkbox" checked={f.retainsVat} onChange={(e) => setF({ ...f, retainsVat: e.target.checked })} /> También retiene 2/3 del IVA <span className="muted small">· por ley solo en honorarios o renta; Fitpass lo hace, Koltin y TotalPass no</span></label> : null}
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
        <label><span className="tag">Cómo te manda el monto a facturar</span>
          <select value={f.amountBasis} onChange={set("amountBasis")}>{(Object.keys(SIM_FROM) as SimFrom[]).map((k) => <option key={k} value={k}>{SIM_FROM[k]}</option>)}</select>
        </label>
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

export function Platforms({ month }: { month: string }) {
  const { data, error } = useLoad<{ platforms: Platform[]; withoutPayment: number }>(`/admin/finance/platforms?month=${month}`);
  const [open, setOpen] = useState<string | null>(null);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;
  return (
    <>
      <p className="muted">Clases tomadas con cada plataforma (de las asistencias de Fitune y de las reservas en SLOU) contra lo que la plataforma pagó del mes. Si el pago por visita baja, revisa el corte de la plataforma.</p>
      {data.withoutPayment ? <p className="notice">{data.withoutPayment} asistencias de Fitune de este mes no traen la forma de pago. Vuelve a importar "Últimas asistencias" en Seguimiento → Importar de Fitune para saber de qué plataforma son.</p> : null}
      <div className="source-grid">
        {data.platforms.map((p) => (
          <button key={p.key} className={p.visits ? "panel source is-set" : "panel source"} onClick={() => setOpen(open === p.key ? null : p.key)} aria-expanded={open === p.key}>
            <span className="tag">{p.name}</span>
            <strong>{p.visits} {p.visits === 1 ? "visita" : "visitas"}</strong>
            <span className="muted">
              <span className="block">{p.clients} {p.clients === 1 ? "clienta" : "clientas"}{p.noShows ? ` · ${p.noShows} no llegaron` : ""}</span>
              <span className="block">Pagó {p.incomeCents ? mxn(p.incomeCents) : "— sin registrar"}{p.perVisitCents ? ` · ${mxn(p.perVisitCents)} por visita` : ""}</span>
              {p.expectedCents != null ? <span className={p.incomeCents < p.expectedCents ? "block neg" : "block"}>Esperado {mxn(p.expectedCents)} ({mxn(p.visitRateCents!)} × {p.visits})</span> : null}
              {p.reportedVisits != null && p.reportedVisits !== p.visits ? <span className="block neg">La plataforma reportó {p.reportedVisits} visitas</span> : null}
            </span>
          </button>
        ))}
      </div>
      {open ? (() => {
        const p = data.platforms.find((x) => x.key === open)!;
        return (
          <section className="panel">
            <h2>Clientas de {p.name} en {monthName(month, { month: "long" })}</h2>
            {p.people.length === 0 ? <p className="muted">Nadie tomó clase con {p.name} este mes.</p> : (
              <ul className="changes">{p.people.map((x) => <li key={x.id}><strong>{x.name}</strong> · {x.visits} {x.visits === 1 ? "clase" : "clases"}</li>)}</ul>
            )}
          </section>
        );
      })() : null}
    </>
  );
}

