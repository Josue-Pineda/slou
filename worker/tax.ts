// Mexican invoice math for a person in RESICO (Régimen Simplificado de Confianza).
// Shared by the server (recorded invoices) and the app (the simulator), so both
// give the same cents. Rates are parts per million: 160000 = 16 %.
//
// - Every invoice adds 16 % VAT.
// - A company (persona moral) withholds 1.25 % ISR and two thirds of the VAT
//   (10.6667 % of the subtotal) and pays the rest: the CFDI total.
// - The studio still owes, each month, RESICO ISR on everything it earned (a flat
//   rate picked by the month's income) minus what was withheld, and the VAT it
//   charged minus what was withheld and the VAT on its own invoiced expenses.

export const VAT_PPM = 160_000;
export const ISR_RET_PPM = 12_500;
export const VAT_RET_PPM = 106_667;

export type InvoiceKind = "moral" | "general";

export interface InvoiceMath { subtotal: number; vat: number; isrRet: number; vatRet: number; total: number }

const part = (cents: number, ppm: number) => Math.round((cents * ppm) / 1_000_000);

export function invoiceMath(subtotal: number, kind: InvoiceKind, rates = { vat: VAT_PPM, isrRet: ISR_RET_PPM, vatRet: VAT_RET_PPM }): InvoiceMath {
  const vat = part(subtotal, rates.vat);
  const isrRet = kind === "moral" ? part(subtotal, rates.isrRet) : 0;
  const vatRet = kind === "moral" ? part(subtotal, rates.vatRet) : 0;
  return { subtotal, vat, isrRet, vatRet, total: subtotal + vat - isrRet - vatRet };
}

// The subtotal behind an amount: what was deposited (a company already withheld),
// or a price to the public with VAT included.
export function subtotalFrom(amount: number, from: "subtotal" | "deposit" | "with_vat", kind: InvoiceKind): number {
  if (from === "subtotal") return amount;
  const factor = from === "with_vat" ? 1_000_000 + VAT_PPM
    : 1_000_000 + VAT_PPM - (kind === "moral" ? ISR_RET_PPM + VAT_RET_PPM : 0);
  return Math.round((amount * 1_000_000) / factor);
}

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
  const received = o.subtotal + o.vat - o.isrRet - o.vatRet;
  return { rate, isr, isrDue, isrInFavor: Math.max(0, o.isrRet - isr), vatDue, received, net: received - isrDue - vatDue };
}

export const pct = (ppm: number) => `${(ppm / 10_000).toLocaleString("es-MX", { maximumFractionDigits: 4 })} %`;
