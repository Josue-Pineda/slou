import { useMemo, useState } from "react";
import { api, mxn, pesos } from "./api";
import { dayLabel, defaultDay, monthName, useAction, useLoad, useVoid } from "./Finance";
import { invoiceMath, monthTaxes, pct, ratesFor, RESICO_BRACKETS, resicoRate, subtotalFrom, type InvoiceKind } from "../worker/tax";
import { Loading, Modal } from "./ui";

// Finanzas → Facturas: a simulator (how much a payment leaves after taxes) and
// the invoices issued in the month with what they mean for the month's taxes.
// The CFDI itself is still stamped in the SAT portal; here it is recorded.

interface Invoice { id: string; issuedOn: string; customer: string; rfc: string | null; kind: InvoiceKind; vatPpm: number; isrRetPpm: number; vatRetPpm: number; sourceId: string | null; source: string | null; concept: string | null; subtotalCents: number; uuid: string | null; paidOn: string | null; voidedAt: string | null }
interface Platform { key: string; name: string; sourceId: string | null; visits: number; noShows: number; clients: number; incomeCents: number; reportedVisits: number | null; visitRateCents: number | null; expectedCents: number | null; perVisitCents: number | null; people: { id: string; name: string; visits: number }[] }

const KIND: Record<InvoiceKind, string> = { moral: "Empresa (retiene)", general: "Persona o público" };
const FROM = { subtotal: "Subtotal (sin IVA)", deposit: "Lo que depositaron", with_vat: "Precio con IVA incluido" } as const;
type From = keyof typeof FROM;
// TotalPass withholds only the ISR (seen on its CFDIs); Fitpass and the rest, ISR and VAT.
const retainsVatByDefault = (name: string) => !/total\s*pass/i.test(name);
const stored = (i: Invoice) => ({ vat: i.vatPpm, isrRet: i.isrRetPpm, vatRet: i.vatRetPpm });

function VatToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <label className="toggle"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> También retiene IVA (10.6667 %) <span className="muted small">· TotalPass solo retiene ISR</span></label>;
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

function Simulator({ platforms, monthIncome }: { platforms: Platform[]; monthIncome: number }) {
  const [f, setF] = useState<{ amount: string; from: From; kind: InvoiceKind; retainsVat: boolean; rate: number | "auto" }>({ amount: "", from: "subtotal", kind: "moral", retainsVat: true, rate: "auto" });
  const cents = f.amount.trim() ? pesos(f.amount) : 0;
  const ok = Number.isFinite(cents) && cents > 0;
  const rates = ratesFor(f.kind, f.retainsVat);
  const sub = ok ? subtotalFrom(cents, f.from, rates) : 0;
  const m = invoiceMath(sub, rates);
  // The ISR rate depends on the whole month's income (Finanzas), not this invoice alone.
  const ratePpm = f.rate === "auto" ? resicoRate(monthIncome) : f.rate;
  const t = monthTaxes({ subtotal: sub, vat: m.vat, isrRet: m.isrRet, vatRet: m.vatRet, vatCredit: 0, ratePpm });
  return (
    <section className="panel">
      <h2>Simulador de factura</h2>
      <p className="muted">Escribe un monto y ve cuánto es la factura, cuánto te depositan y cuánto te queda después de impuestos (RESICO).</p>
      {platforms.some((p) => p.incomeCents) ? (
        <div className="chips">
          {platforms.filter((p) => p.incomeCents).map((p) => (
            <button key={p.key} className="chip" onClick={() => setF({ ...f, amount: String(p.incomeCents / 100), from: "deposit", kind: "moral", retainsVat: retainsVatByDefault(p.name) })}>{p.name}: {mxn(p.incomeCents)}</button>
          ))}
        </div>
      ) : null}
      <div className="product-form">
        <div className="form-row">
          <label><span className="tag">Monto</span><input inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Ese monto es</span>
            <select value={f.from} onChange={(e) => setF({ ...f, from: e.target.value as From })}>{(Object.keys(FROM) as From[]).map((k) => <option key={k} value={k}>{FROM[k]}</option>)}</select>
          </label>
        </div>
        <div className="seg kind" role="radiogroup" aria-label="A quién se factura">
          {(Object.keys(KIND) as InvoiceKind[]).map((k) => <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}
        </div>
        {f.kind === "moral" ? <VatToggle value={f.retainsVat} onChange={(v) => setF({ ...f, retainsVat: v })} /> : null}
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
          <h3 className="tag">Lo que todavía pagas al SAT</h3>
          <Row label="ISR del mes" note={`${pct(t.rate)} del subtotal${m.isrRet ? `, menos ${mxn(m.isrRet)} ya retenido` : ""}`} cents={t.isrDue} sign="−" />
          {t.isrInFavor ? <p className="muted small">La retención de 1.25 % es mayor que tu tasa: {mxn(t.isrInFavor)} quedan a tu favor.</p> : null}
          <Row label="IVA por pagar" note={m.vatRet ? "el IVA cobrado menos el retenido" : "el IVA cobrado"} cents={t.vatDue} sign="−" />
          <Row label="Te queda neto" cents={t.net} strong note={`${Math.round((t.net / m.subtotal) * 1000) / 10} % del subtotal`} />
          <p className="muted small">El IVA de tus gastos con factura (renta, luz, insumos) se resta del IVA por pagar; eso se ve en el resumen del mes.</p>
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- Invoices

export function Invoices({ month }: { month: string }) {
  const voidRow = useVoid();
  const act = useAction();
  const { data, error, reload } = useLoad<{ invoices: Invoice[] }>(`/admin/invoices?month=${month}`);
  const p = useLoad<{ platforms: Platform[] }>(`/admin/finance/platforms?month=${month}`);
  // RESICO ISR is a rate on everything earned in the month, invoiced or not.
  const summary = useLoad<{ income: { total: number } }>(`/admin/finance/summary?month=${month}`);
  const [form, setForm] = useState(false);
  const [credit, setCredit] = useState("");
  const live = useMemo(() => (data?.invoices ?? []).filter((i) => !i.voidedAt), [data]);
  const sums = useMemo(() => live.reduce((s, i) => {
    const m = invoiceMath(i.subtotalCents, stored(i));
    return { subtotal: s.subtotal + m.subtotal, vat: s.vat + m.vat, isrRet: s.isrRet + m.isrRet, vatRet: s.vatRet + m.vatRet };
  }, { subtotal: 0, vat: 0, isrRet: 0, vatRet: 0 }), [live]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loading />;
  const vatCredit = credit.trim() ? pesos(credit) || 0 : 0;
  const earned = Math.max(summary.data?.income.total ?? 0, sums.subtotal);
  const t = monthTaxes({ ...sums, vatCredit, ratePpm: resicoRate(earned) });

  return (
    <>
      <div className="head-actions section-actions">
        <button className="primary" onClick={() => setForm(true)}>Registrar factura</button>
      </div>
      <Simulator platforms={p.data?.platforms ?? []} monthIncome={earned} />

      <section className="panel">
        <h2>Facturas de {monthName(month, { month: "long" })}</h2>
        {data.invoices.length === 0 ? <p className="muted">Registra aquí cada factura que emitas en el portal del SAT; el resumen de impuestos se arma solo.</p> : (
          <div className="table-wrap">
            <table className="data compact">
              <thead><tr><th>Fecha</th><th>Para</th><th className="num">Subtotal</th><th className="num">Te depositan</th><th>Estado</th><th /></tr></thead>
              <tbody>
                {data.invoices.map((i) => {
                  const m = invoiceMath(i.subtotalCents, stored(i));
                  return (
                    <tr key={i.id} className={i.voidedAt ? "voided" : ""}>
                      <td>{dayLabel(i.issuedOn)}</td>
                      <td>{i.customer}<span className="muted block">{i.rfc ?? KIND[i.kind]}{i.concept ? ` · ${i.concept}` : ""}</span></td>
                      <td className="num">{mxn(m.subtotal)}</td><td className="num">{mxn(m.total)}</td>
                      <td>{i.voidedAt ? <span className="muted">Cancelada</span> : i.paidOn ? `Pagada ${dayLabel(i.paidOn)}`
                        : <button className="link" onClick={() => act(() => api(`/admin/invoices/${i.id}`, { method: "PATCH", body: { paidOn: defaultDay(month) } }), "Marcada como pagada", reload)}>Marcar pagada</button>}</td>
                      <td>{i.voidedAt ? null : <button className="link" onClick={() => voidRow(`/admin/invoices/${i.id}`, "Factura cancelada", reload)}>Cancelar</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {live.length ? (
        <section className="panel">
          <h2>Impuestos estimados de {monthName(month, { month: "long" })}</h2>
          <div className="tax-lines">
            <Row label="Subtotal facturado" cents={sums.subtotal} />
            <Row label="IVA trasladado" cents={sums.vat} sign="+" />
            <Row label="ISR retenido por empresas" cents={sums.isrRet} sign="−" />
            <Row label="IVA retenido por empresas" cents={sums.vatRet} sign="−" />
            <Row label="Te depositan en total" cents={t.received} strong />
            <Row label="ISR RESICO" note={`${pct(t.rate)} (por ${mxn(earned)} del mes) sobre ${mxn(sums.subtotal)} = ${mxn(t.isr)}, menos lo retenido`} cents={t.isrDue} sign="−" />
            {t.isrInFavor ? <p className="muted small">Retuvieron {mxn(t.isrInFavor)} más de lo que te toca pagar de ISR: saldo a tu favor.</p> : null}
            <label className="inline-field"><span className="tag">IVA de tus gastos con factura <span className="muted">(opcional)</span></span>
              <input inputMode="decimal" placeholder="$0" value={credit} onChange={(e) => setCredit(e.target.value)} /></label>
            <Row label="IVA por pagar" cents={t.vatDue} sign="−" />
            <Row label="Te queda neto" cents={t.net} strong />
          </div>
          <p className="muted small">Estimado para planear. El ISR de RESICO se calcula sobre todo lo cobrado en el mes; si hubo ventas sin factura individual, van en la factura global y también cuentan. La declaración la confirma tu contador.</p>
        </section>
      ) : null}

      {form ? <InvoiceForm month={month} platforms={p.data?.platforms ?? []} onClose={() => setForm(false)} onSaved={() => { setForm(false); reload(); }} /> : null}
    </>
  );
}

function InvoiceForm({ month, platforms, onClose, onSaved }: { month: string; platforms: Platform[]; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ issuedOn: defaultDay(month), customer: "", rfc: "", kind: "moral" as InvoiceKind, retainsVat: true, sourceId: "", concept: "", amount: "", from: "subtotal" as From, uuid: "", paid: false });
  const cents = f.amount.trim() ? pesos(f.amount) : 0;
  const rates = ratesFor(f.kind, f.retainsVat);
  const sub = Number.isFinite(cents) && cents > 0 ? subtotalFrom(cents, f.from, rates) : 0;
  const m = invoiceMath(sub, rates);
  const pick = (id: string) => {
    const x = platforms.find((p) => p.sourceId === id);
    setF({ ...f, sourceId: id, customer: x ? x.name : f.customer, kind: x ? "moral" : f.kind, retainsVat: x ? retainsVatByDefault(x.name) : f.retainsVat, amount: x?.incomeCents ? String(x.incomeCents / 100) : f.amount, from: x?.incomeCents ? "deposit" : f.from, concept: f.concept || (x ? "Servicios de clases de pilates" : "") });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    act(() => api("/admin/invoices", { method: "POST", body: { issuedOn: f.issuedOn, period: month, customer: f.customer, rfc: f.rfc || null, kind: f.kind, sourceId: f.sourceId || null,
      concept: f.concept, subtotalCents: sub, retainsVat: f.retainsVat, uuid: f.uuid || null, paidOn: f.paid ? f.issuedOn : null } }), "Factura registrada", onSaved);
  };
  return (
    <Modal title={`Factura de ${monthName(month)}`} onClose={onClose}>
      <form className="product-form" onSubmit={submit}>
        {platforms.some((p) => p.sourceId) ? (
          <label><span className="tag">¿Es de una plataforma?</span>
            <select value={f.sourceId} onChange={(e) => pick(e.target.value)}>
              <option value="">No, otro cliente</option>
              {platforms.filter((p) => p.sourceId).map((p) => <option key={p.key} value={p.sourceId!}>{p.name}{p.incomeCents ? ` · depositó ${mxn(p.incomeCents)}` : ""}</option>)}
            </select>
          </label>
        ) : null}
        <div className="form-row">
          <label><span className="tag">Para</span><input required value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} /></label>
          <label><span className="tag">RFC <span className="muted">(opcional)</span></span><input value={f.rfc} autoCapitalize="characters" onChange={(e) => setF({ ...f, rfc: e.target.value })} /></label>
        </div>
        <div className="seg kind" role="radiogroup" aria-label="Tipo de cliente">
          {(Object.keys(KIND) as InvoiceKind[]).map((k) => <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={f.kind === k ? "on" : ""} onClick={() => setF({ ...f, kind: k })}>{KIND[k]}</button>)}
        </div>
        {f.kind === "moral" ? <VatToggle value={f.retainsVat} onChange={(v) => setF({ ...f, retainsVat: v })} /> : null}
        <div className="form-row">
          <label><span className="tag">Monto</span><input required inputMode="decimal" placeholder="$" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label><span className="tag">Ese monto es</span>
            <select value={f.from} onChange={(e) => setF({ ...f, from: e.target.value as From })}>{(Object.keys(FROM) as From[]).map((k) => <option key={k} value={k}>{FROM[k]}</option>)}</select>
          </label>
        </div>
        {sub ? <p className="muted hint">Subtotal {mxn(m.subtotal)} + IVA {mxn(m.vat)}{m.isrRet ? ` − retenciones ${mxn(m.isrRet + m.vatRet)}` : ""} = total {mxn(m.total)}</p> : null}
        <div className="form-row">
          <label><span className="tag">Fecha</span><input type="date" required value={f.issuedOn} onChange={(e) => setF({ ...f, issuedOn: e.target.value })} /></label>
          <label><span className="tag">Concepto <span className="muted">(opcional)</span></span><input value={f.concept} onChange={(e) => setF({ ...f, concept: e.target.value })} /></label>
        </div>
        <label><span className="tag">Folio fiscal (UUID) <span className="muted">(opcional)</span></span><input value={f.uuid} onChange={(e) => setF({ ...f, uuid: e.target.value })} /></label>
        <label className="toggle"><input type="checkbox" checked={f.paid} onChange={(e) => setF({ ...f, paid: e.target.checked })} /> Ya está pagada</label>
        <button type="submit" className="primary" disabled={!sub}>Guardar factura</button>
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

