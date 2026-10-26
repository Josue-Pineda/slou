// Reads the CSV exports of two Fitune reports (Reportes → "Membresías y packs"
// and "Últimas asistencias (visitas)"). Columns are found by name, so their
// order can change; dates are accepted in the formats Metabase exports.

const MONTHS: Record<string, number> = {
  ene: 1, enero: 1, jan: 1, january: 1, feb: 2, febrero: 2, february: 2, mar: 3, marzo: 3, march: 3, abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5, jun: 6, junio: 6, june: 6, jul: 7, julio: 7, july: 7, ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, septiembre: 9, september: 9, oct: 10, octubre: 10, october: 10, nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// → { date: "YYYY-MM-DD", time: "HH:MM" | null } or null.
export function parseFituneDate(raw: string): { date: string; time: string | null } | null {
  const s = fold(raw);
  if (!s) return null;
  let y = 0, m = 0, d = 0;
  const iso = /(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2}))?/.exec(s);
  if (iso) return { date: `${iso[1]}-${iso[2]}-${iso[3]}`, time: iso[4] ? `${iso[4]}:${iso[5]}` : null };
  const dmy = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (dmy) { d = +dmy[1]; m = +dmy[2]; y = +dmy[3]; }
  else {
    const word = Object.keys(MONTHS).sort((a, b) => b.length - a.length).find((k) => new RegExp(`\\b${k}\\b`).test(s));
    const year = /\b(20\d{2})\b/.exec(s);
    if (!word || !year) return null;
    m = MONTHS[word]; y = +year[1];
    // "octubre 26, 2026" or "25 de octubre de 2026": the day is the 1–2 digit number that is not the year or the time.
    const day = s.replace(/\d{1,2}:\d{2}/g, " ").replace(/\b20\d{2}\b/, " ").match(/\b(\d{1,2})\b/);
    if (!day) return null;
    d = +day[1];
  }
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = /(\d{1,2}):(\d{2})\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/.exec(s);
  let time: string | null = null;
  if (t) {
    let h = +t[1];
    const ap = t[3]?.replace(/[^ap]/g, "");
    if (ap === "p" && h < 12) h += 12;
    if (ap === "a" && h === 12) h = 0;
    time = `${pad(h)}:${t[2]}`;
  }
  return { date: `${y}-${pad(m)}-${pad(d)}`, time };
}

const col = (header: string[], ...names: string[]) => {
  const h = header.map(fold);
  for (const n of names.map(fold)) {
    const i = h.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
};

export type FituneKind = "packs" | "attendance";

// Which report a file is, from its headers.
export function detectKind(header: string[]): FituneKind | null {
  if (col(header, "Fecha de compra") >= 0 && col(header, "Membresía", "Membresia") >= 0) return "packs";
  if (col(header, "Fecha y hora de servicio") >= 0) return "attendance";
  return null;
}

// Fitune's "Status Type": Attended / No show / Cancelled / Booked (any language).
function status(raw: string): string | null {
  const s = fold(raw);
  if (/attend|asist/.test(s)) return "attended";
  if (/no.?show|ausen/.test(s)) return "no_show";
  if (/cancel/.test(s)) return "cancelled";
  if (/book|reserv|pend/.test(s)) return "booked";
  return null;
}

export function toFituneRows(table: string[][]): { kind: FituneKind | null; rows: Record<string, string | null>[]; skipped: number } {
  const [header = [], ...body] = table;
  const kind = detectKind(header);
  if (!kind) return { kind: null, rows: [], skipped: 0 };
  const rows: Record<string, string | null>[] = [];
  let skipped = 0;
  if (kind === "packs") {
    const iEmail = col(header, "Correo del contacto", "Comprado por", "Correo"), iName = col(header, "Contacto"), iMem = col(header, "Membresía", "Membresia");
    const iBuy = col(header, "Fecha de compra"), iFreq = col(header, "Frecuencia");
    for (const r of body) {
      if (!r.some((x) => x.trim())) continue;
      const when = parseFituneDate(r[iBuy] ?? "");
      if (!when || !r[iEmail]?.trim()) { skipped++; continue; }
      rows.push({ email: r[iEmail].trim(), name: r[iName] ?? null, membership: r[iMem]?.trim() ?? "", purchasedOn: when.date, frequency: iFreq >= 0 ? r[iFreq] : null });
    }
  } else {
    const iEmail = col(header, "Correo"), iName = col(header, "Contacto"), iPhone = col(header, "Móvil", "Movil", "Teléfono", "Telefono");
    const iWhen = col(header, "Fecha y hora de servicio"), iClass = col(header, "Nombre del servicio"), iStatus = col(header, "Status Type", "Tipo de estado");
    const iPay = col(header, "Opción de pago", "Opcion de pago");
    for (const r of body) {
      if (!r.some((x) => x.trim())) continue;
      const when = parseFituneDate(r[iWhen] ?? "");
      const st = status(r[iStatus] ?? "attended");
      if (!when || !st || !r[iEmail]?.trim()) { skipped++; continue; }
      rows.push({ email: r[iEmail].trim(), name: r[iName] ?? null, phone: iPhone >= 0 ? r[iPhone] : null, classDate: when.date, classTime: when.time,
        className: iClass >= 0 ? r[iClass] : null, status: st, payment: iPay >= 0 ? r[iPay] : null });
    }
  }
  return { kind, rows, skipped };
}
