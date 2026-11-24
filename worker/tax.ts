// Mexican invoice math for a person in RESICO (Régimen Simplificado de Confianza).
// Shared by the server (recorded invoices) and the app (the simulator), so both
// give the same cents. Rates are parts per million: 160000 = 16 %.
//
// - Every invoice adds 16 % VAT.
// - A company (persona moral) withholds 1.25 % ISR and may withhold two thirds
//   of the VAT (10.6667 % of the subtotal). Koltin and Fitpass withhold both.
// - The studio still owes, each month, RESICO ISR on everything it earned (a flat
//   rate picked by the month's income) minus what was withheld, and the VAT it
//   charged minus what was withheld and the VAT on its own invoiced expenses.

export const VAT_PPM = 160_000;
export const ISR_RET_PPM = 12_500;
export const VAT_RET_PPM = 106_667;

export type InvoiceKind = "moral" | "general";

export interface InvoiceMath { subtotal: number; vat: number; isrRet: number; vatRet: number; total: number }

const part = (cents: number, ppm: number) => Math.round((cents * ppm) / 1_000_000);

export const ratesFor = (kind: InvoiceKind, retainsVat = true) =>
  ({ vat: VAT_PPM, isrRet: kind === "moral" ? ISR_RET_PPM : 0, vatRet: kind === "moral" && retainsVat ? VAT_RET_PPM : 0 });

// vatCents: a VAT amount fixed on the invoice instead of subtotal × rate, for a
// CFDI stamped with a VAT within the SAT's rounding. The SAT portal computes VAT
// itself (subtotal × rate), so invoices made there leave it NULL; TotalPass's own
// figure (splitWithVat) is shown beside its invoices, not stamped.
export function invoiceMath(subtotal: number, rates: { vat: number; isrRet: number; vatRet: number }, vatCents?: number | null): InvoiceMath {
  const vat = vatCents ?? part(subtotal, rates.vat);
  const isrRet = part(subtotal, rates.isrRet);
  const vatRet = part(subtotal, rates.vatRet);
  return { subtotal, vat, isrRet, vatRet, total: subtotal + vat - isrRet - vatRet };
}

// A single receipt can cover the invoice and still leave a bank excess.
export function invoicePayment(total: number, received: number) {
  const applied = Math.min(total, received);
  return { applied, balance: total - applied, excess: received - applied };
}

// The subtotal behind an amount: what was deposited (a company already withheld),
// or a price to the public with VAT included.
export function subtotalFrom(amount: number, from: "subtotal" | "deposit" | "with_vat", rates: { vat: number; isrRet: number; vatRet: number }): number {
  if (from === "subtotal") return amount;
  const factor = from === "with_vat" ? 1_000_000 + rates.vat : 1_000_000 + rates.vat - rates.isrRet - rates.vatRet;
  return Math.round((amount * 1_000_000) / factor);
}

// TotalPass's own calculator: it emails "Total visitas con comisión" (the amount
// with VAT) and splits it as subtotal = amount / 1.16 rounded, VAT = the rest.
export function splitWithVat(gross: number, vatPpm = VAT_PPM) {
  const subtotal = Math.round((gross * 1_000_000) / (1_000_000 + vatPpm));
  return { subtotal, vat: gross - subtotal };
}

// A fixed VAT is accepted only within a cent of subtotal × rate, the rounding the
// SAT tolerates on a CFDI line.
export const vatWithinRounding = (subtotal: number, vatPpm: number, vatCents: number) => Math.abs(vatCents - part(subtotal, vatPpm)) <= 1;

// RESICO monthly ISR (art. 113-E LISR): one flat rate on the whole month's income,
// chosen by how much it was. Limits in cents.
export const RESICO_BRACKETS = [
  { upTo: 2_500_000, ppm: 10_000 },
  { upTo: 5_000_000, ppm: 11_000 },
  { upTo: 8_333_333, ppm: 15_000 },
  { upTo: 20_833_333, ppm: 20_000 },
  { upTo: 350_000_000, ppm: 25_000 },
];
export const resicoRate = (monthIncome: number) => (RESICO_BRACKETS.find((b) => monthIncome <= b.upTo) ?? RESICO_BRACKETS[RESICO_BRACKETS.length - 1]).ppm;

// What the month leaves after taxes, from its invoiced subtotals.
export function monthTaxes(o: { subtotal: number; vat: number; isrRet: number; vatRet: number; vatCredit: number; ratePpm?: number }) {
  const rate = o.ratePpm ?? resicoRate(o.subtotal);
  const isr = part(o.subtotal, rate);
  const isrDue = Math.max(0, isr - o.isrRet);
  const vatDue = Math.max(0, o.vat - o.vatRet - o.vatCredit);
  // More VAT paid on expenses (and withheld) than charged: a balance in her favor for the next months (LIVA 6).
  const vatInFavor = Math.max(0, o.vatRet + o.vatCredit - o.vat);
  const received = o.subtotal + o.vat - o.isrRet - o.vatRet;
  return { rate, isr, isrDue, isrInFavor: Math.max(0, o.isrRet - isr), vatDue, vatInFavor, received, net: received - isrDue - vatDue };
}

export const pct = (ppm: number) => `${(ppm / 10_000).toLocaleString("es-MX", { maximumFractionDigits: 4 })} %`;
