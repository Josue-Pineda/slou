// Use a fresh local SLOU_STATE. Covers privacy and the server's logout contract.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const base = process.argv[2], state = process.env.SLOU_STATE;
assert.ok(/^http:\/\/localhost:\d+$/.test(base ?? "") && state, "local server and explicit SLOU_STATE required");
function client() {
  let cookie = "";
  return async (method, path, body, raw = false) => {
    const res = await fetch(base + "/api" + path, {
      method,
      headers: { Origin: base, Cookie: cookie, ...(body ? { "Content-Type": raw ? "image/jpeg" : "application/json" } : {}) },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined,
    });
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
    return res;
  };
}
const [a, b, c, hidden, anonymous] = Array.from({ length: 5 }, client);
const stamp = Date.now();
const ids = [];
for (const [i, user] of [a, b, c, hidden].entries()) {
  const res = await user("POST", "/register", { firstName: ["Ana", "Bea", "Celia", "Diana"][i], lastName: "Privado",
    email: `ranking-${i}-${stamp}@slou.test`, phone: `556${String(stamp).slice(-6)}${i}`, privacyAccepted: true });
  assert.equal(res.status, 200);
  ids.push((await res.json()).user.id);
}
const today = new Date(stamp - 6 * 3600000).toISOString().slice(0, 10);
const visits = [];
for (const [i, id] of ids.entries()) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  for (let j = 0; j < [2, 1, 1, 3][i]; j++) visits.push(`('${crypto.randomUUID()}','${id}','qa','${today}','attended','${today}')`);
}
visits.push(`('${crypto.randomUUID()}','${ids[1]}','qa','${today}','no_show','${today}')`);
visits.push(`('${crypto.randomUUID()}','${ids[1]}','qa','2000-01-01','attended','${today}')`);
execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--command",
  `INSERT INTO client_visits (id,user_id,source,class_date,status,created_at) VALUES ${visits.join(",")}`]);
const ranking = "/me/visit-ranking";
assert.equal((await anonymous("GET", ranking)).status, 401);
assert.deepEqual(await (await a("GET", ranking)).json(), { participating: false, entries: [] });
for (const u of [a,b,c]) assert.equal((await u("PATCH", ranking, { participating: true })).status, 200);
assert.deepEqual(await (await a("GET", ranking)).json(), { participating: true, entries: [
  { place: 1, firstName: "Ana", mine: true }, { place: 2, firstName: "Bea", mine: false },
  { place: 2, firstName: "Celia", mine: false },
] });
assert.equal((await a("PATCH", ranking, { participating: false })).status, 200);
assert.deepEqual((await (await b("GET", ranking)).json()).entries.map(e => e.firstName), ["Bea", "Celia"]);
console.log("PASS ranking: opt-in, opt-out, attended in current month, ties, exact payload without counts");

const photo = "/me/profile-photo";
const jpeg = readFileSync("android/app/src/main/res/drawable/studio.jpg");
assert.equal((await a("POST", photo, Buffer.alloc(512 * 1024 + 1), true)).status, 413);
assert.equal((await a("POST", photo, Buffer.from("not an image"), true)).status, 400);
assert.equal((await a("POST", photo, jpeg, true)).status, 200);
const me = await (await a("GET", "/me")).json();
assert.equal(me.customPhoto, true);
const photoQuery = new URL(me.user.photoUrl).search;
const image = await a("GET", photo + photoQuery);
assert.equal(image.headers.get("cache-control"), "private, no-store");
assert.deepEqual(Buffer.from(await image.arrayBuffer()), jpeg);
assert.equal((await b("GET", photo + photoQuery)).status, 404);
assert.equal((await anonymous("GET", photo + photoQuery)).status, 401);
assert.equal((await a("DELETE", photo)).status, 200);
assert.equal((await a("GET", photo + photoQuery)).status, 404);
console.log("PASS photo: validation, private owner-only bytes, no cache, removal");

const deviceId = crypto.randomUUID();
const { token } = await (await a("POST", "/auth/device/register", { deviceId })).json();
assert.ok(token);
assert.equal((await a("POST", "/auth/logout", {})).status, 200);
assert.equal((await a("GET", "/me")).status, 401);
assert.equal((await a("POST", "/auth/device", { token })).status, 200);
assert.equal((await (await a("GET", "/me")).json()).user.id, ids[0]);
assert.equal((await a("POST", "/auth/device/forget", { deviceId })).status, 200);
assert.equal((await anonymous("POST", "/auth/device", { token })).status, 401);
console.log("PASS biometric server contract: close session, reenter with token, revoke from settings");
