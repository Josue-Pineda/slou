// Mexican numbers: accepts "55 1234 5678", "+52 55…", "+52 1 55…" and keeps the 10 digits.
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let digits = input.replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("521")) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith("52")) digits = digits.slice(2);
  return /^\d{10}$/.test(digits) && plausibleMx(digits) ? digits : null;
}

// A Mexican 10-digit number starts with its area code (2–9), and placeholders
// typed to get past a form ("9999999999", "1234567890") are not a phone.
const plausibleMx = (d: string) =>
  /^[2-9]/.test(d) && !/^(\d)\1{9}$/.test(d) && !"01234567890123456789".includes(d) && !"98765432109876543210".includes(d);

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}

export function cleanName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.trim().replace(/\s+/g, " ");
  return name.length >= 1 && name.length <= 60 ? name : null;
}

export const REFERRAL_SOURCES = ["instagram", "recomendacion", "clase", "pasaba", "otro"];
