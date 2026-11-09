// Parsers and schedule of the extension's nightly platform sync
// (extension/fitune-sync/platforms.js). Run: npm run test:extension
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
// The extension's scripts are classic service-worker scripts (importScripts):
// load them the same way, in one shared scope.
const ctx = vm.createContext({ module: { exports: {} }, URL });
for (const f of ["when.js", "platforms.js"]) vm.runInContext(readFileSync(new URL(`../extension/fitune-sync/${f}`, import.meta.url), "utf8"), ctx);
// Values come from another realm: compare them as plain JSON.
const p = Object.fromEntries(Object.entries(ctx.module.exports).map(([k, f]) => [k, typeof f === "function" ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? "null") : f]));

const csv = 'id,fecha,asistencia,clase\n101,2026-11-08 07:00,"2 / 6",Reformer\n102,08/11/2026 18:00,0 / 6,"Reformer, nivel 2"\n';
assert.deepEqual(p.fitpassLists(csv), [
  { id: "101", date: "2026-11-08", time: "07:00", count: 2 },
  { id: "102", date: "2026-11-08", time: "18:00", count: 0 },
]);
assert.equal(p.fitpassLists("<html>login</html>"), null);

const td = (xs) => `<tr>${xs.map((x) => `<td>${x}</td>`).join("")}</tr>`;
const html = `<table><thead><tr><th>a</th></tr></thead><tbody>
${td(["1", "x", "x", "<b>Ana López</b><br>ana@x.com", "", "", "", "ASISTIÓ"])}
${td(["2", "x", "x", "Bea Ruiz bea@y.mx", "", "", "", "FALTÓ"])}
${td(["3", "x", "x", "Caro Díaz", "", "", "", "<span>ASISTIÓ</span>"])}
</tbody></table>`;
assert.deepEqual(p.fitpassNames(html), ["Ana López", "Caro Díaz"]);

const wh = "Header\nNov 1\n9 check-ins\nCheck-ins per day\nNov 7\n1 check-in\nNov 8\n2 check-ins\n";
assert.deepEqual(p.wellhubDays(wh, "2026"), [{ date: "2026-11-07", count: 1 }, { date: "2026-11-08", count: 2 }]);
assert.equal(p.wellhubDays("Sign in", "2026"), null);

assert.equal("María Pérez PELM900101MDFRRR09".replace(ctx.module.exports.CURP, ""), "María Pérez");
assert.deepEqual(p.dateTime("08/11/2026 07:05"), { date: "2026-11-08", time: "07:05" });

// Once a night after 11 pm (Mexico City, UTC-6), or right away after a missed night.
const at = (iso) => new Date(iso);
const week = { from: "2026-11-03", to: "2026-11-09", date: "2026-11-09" };
assert.equal(p.platformsDue(at("2026-11-09T20:00:00Z"), "2026-11-08"), null); // 2 pm, last night done
assert.deepEqual(p.platformsDue(at("2026-11-10T05:30:00Z"), "2026-11-08"), week); // 11:30 pm
assert.equal(p.platformsDue(at("2026-11-10T05:30:00Z"), "2026-11-09"), null);
assert.deepEqual(p.platformsDue(at("2026-11-09T20:00:00Z"), "2026-11-07"), week); // a night was missed
console.log("extension platforms: ALL PASSED");
