import { readFileSync, writeFileSync } from "node:fs";
const repo = process.argv[2], dir = process.argv[3];
const { parseCsv } = await import(`${repo}/src/csv.ts`);
const { toFituneRows } = await import(`${repo}/src/fitune.ts`);
for (const f of ["contactos", "paquetes", "asistencias"]) {
  const r = toFituneRows(parseCsv(readFileSync(`${dir}/${f}.csv`, "utf8")));
  writeFileSync(`${dir}/${f}.rows.json`, JSON.stringify({ kind: r.kind, rows: r.rows }));
  console.log(f, r.kind, r.rows.length, "skipped", r.skipped);
}
