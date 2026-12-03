// Minimal CSV reader for customer imports: quoted fields, "" escapes, CRLF,
// a UTF-8 BOM, and comma or semicolon separators (Excel in Spanish saves with ";").
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows; // blank rows stay, so reported line numbers match the spreadsheet
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");

// Column names we recognize, including the app's own export ("Nombre,Apellido,Teléfono,Correo,Acepta promociones").
const COLUMNS: Record<string, string[]> = {
  firstName: ["nombre", "nombres", "firstname", "name", "nombrecompleto", "fullname"],
  lastName: ["apellido", "apellidos", "lastname", "surname"],
  phone: ["telefono", "celular", "movil", "whatsapp", "phone", "tel", "mobile"],
  email: ["correo", "email", "mail", "correoelectronico", "emailaddress"],
  marketingOptIn: ["aceptapromociones", "promociones", "marketing", "optin"],
};

export interface ImportRow { line: number; firstName: string; lastName: string; phone: string; email: string; marketingOptIn: boolean }

export function toCustomerRows(table: string[][]): { rows: ImportRow[]; missing: string[] } {
  const [header = [], ...body] = table;
  const keys = header.map(norm);
  const col = (field: string) => keys.findIndex((k) => COLUMNS[field].includes(k));
  const idx = { firstName: col("firstName"), lastName: col("lastName"), phone: col("phone"), email: col("email"), marketingOptIn: col("marketingOptIn") };
  const missing = (["firstName", "phone", "email"] as const).filter((f) => idx[f] < 0);
  if (missing.length) return { rows: [], missing };
  const at = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
  const rows = body.map((r, n) => {
    let firstName = at(r, idx.firstName), lastName = at(r, idx.lastName);
    // A single "Nombre completo" column: "Ruiz, Ana" is last name first; otherwise
    // the first word is the name and the rest the last name.
    if (idx.lastName < 0) {
      const full = firstName;
      if (full.includes(",")) [lastName, firstName] = full.split(",", 2).map((x) => x.trim());
      else [firstName, lastName] = [full.split(/\s+/)[0] ?? "", full.split(/\s+/).slice(1).join(" ")];
    }
    return {
      line: n + 2, // spreadsheet row number, counting the header
      firstName, lastName, phone: at(r, idx.phone), email: at(r, idx.email),
      marketingOptIn: /^(si|sí|yes|1|true|x)$/i.test(at(r, idx.marketingOptIn)),
      blank: !r.some((c) => c.trim()),
    };
  }).filter((r) => !r.blank).map(({ blank: _, ...r }) => r);
  return { rows, missing: [] };
}

// Export tabular data as UTF-8 CSV with BOM so Excel opens Spanish accents cleanly.
const csvCell = (v: string | number | null | undefined) => {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const lines = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
