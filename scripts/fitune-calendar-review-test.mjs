// Real Worker/D1 integration against an isolated local Vite server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:5173";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Use a local, disposable database");
const token = process.env.FITUNE_SYNC_TOKEN
  ?? /^FITUNE_SYNC_TOKEN=(.+)$/m.exec(readFileSync(new URL("../.dev.vars", import.meta.url), "utf8"))?.[1].trim();
assert.ok(token, "Set FITUNE_SYNC_TOKEN for the local server and the test");
const from = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const to = new Date(Date.parse(from) + 86_400_000).toISOString().slice(0, 10);
const weekday = (date) => (new Date(date).getUTCDay() + 6) % 7 + 1;
let cookie;
async function call(method, path, body, options = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      Origin: options.extension ? "chrome-extension://review-test" : base,
      ...(options.extension ? { Authorization: `Bearer ${options.token ?? token}` } : cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body && JSON.stringify(body),
  });
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  const data = await res.json();
  assert.equal(res.status, options.status ?? 200, `${method} ${path} ${JSON.stringify(data)}`);
  return data;
}

await call("GET", "/admin/fitune/calendar-review", undefined, { status: 401 });
await call("POST", "/auth/dev", { email: "admin@slou.test" });
const suffix = Date.now().toString(36);
const titular = await call("POST", "/admin/finance/teachers", { name: `Titular ${suffix}`, scheme: "per_class_flat", rateCents: 23000 });
const cover = await call("POST", "/admin/finance/teachers", { name: `Cobertura ${suffix}`, scheme: "per_class_flat", rateCents: 23500 });
await call("POST", "/admin/finance/schedule", { teacherId: titular.id, weekdays: [weekday(from)], time: "06:30" });
await call("POST", "/admin/finance/schedule", { teacherId: titular.id, weekdays: [weekday(to)], time: "13:30" });
const getDay = (date) => call("GET", `/staff/classes/day?date=${date}`);
const taught = (await getDay(from)).slots.find((s) => s.time === "06:30");
const planned = (await getDay(to)).slots.find((s) => s.time === "13:30");
assert.ok(taught?.slotId && planned?.slotId);
await call("POST", "/admin/finance/classes", { teacherId: cover.id, scheduleId: taught.slotId, date: from, people: 1 });
await call("PUT", "/staff/classes/day/teachers", { date: to, changes: [{ scheduleId: planned.slotId, teacherId: cover.id }] });

const event = (id, date, time, cancelled = false) => ({ id, date, time, cancelled, name: "Pulse", teacher: "Maestra de Fitune" });
const upload = (events, options = {}) => call("POST", "/fitune/calendar-review", { from, to, events }, { extension: true, ...options });
const initial = [event("11", from, "06:30"), event("12", to, "13:30"), event("13", to, "15:00")];
await upload(initial, { status: 401, token: "incorrect" });
await upload(initial);
const updated = [...initial.slice(0, 2), event("13", to, "16:00"), event("14", from, "06:30", true)];
await upload(updated);
await upload([...updated].reverse());
await upload([...updated, updated[0]], { status: 400 });
const { review } = await call("GET", "/admin/fitune/calendar-review");
const row = (date, time) => review.rows.find((x) => x.date === date && x.time === time);
const old = row(from, "06:30");
assert.equal(old.local[0].source, "recorded");
assert.equal(old.local[0].teacher, `Cobertura ${suffix}`);
assert.equal(old.local[0].regularTeacher, `Titular ${suffix}`);
assert.deepEqual(old.fitune.map((x) => [x.id, x.cancelled]), [["11", false], ["14", true]]);
assert.equal(row(to, "13:30").local[0].source, "coverage");
assert.equal(row(to, "13:30").local[0].teacher, `Cobertura ${suffix}`);
assert.equal(row(to, "16:00").fitune[0].movedFrom, `${to} 15:00`);
assert.equal((await getDay(from)).slots.find((s) => s.slotId === taught.slotId).taughtById, cover.id);
assert.equal((await getDay(to)).slots.find((s) => s.slotId === planned.slotId).teacherId, cover.id);
console.log("Fitune calendar review: ALL PASSED");
