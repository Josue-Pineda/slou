// Unit checks for worker/appattest.ts and worker/apns.ts against a real App
// Attest object (fixture from bas-d/appattest, BSD-3-Clause) — the simulator
// cannot attest, so this is the only place the verifier meets Apple's format.
// Run: node scripts/appattest-test.mjs (Node 22+ strips the TypeScript types).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyAttestation, fromB64 } from "../worker/appattest.ts";
import { providerToken } from "../worker/apns.ts";

const f = JSON.parse(readFileSync(new URL("./fixtures/appattest.json", import.meta.url)));
const hash = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", fromB64(s)));
const base = {
  appId: f.appId, keyId: f.keyId, attestation: fromB64(f.attestation), clientDataHash: await hash(f.clientData),
  allowDevelopment: true, now: new Date(f.verifiedAt),
};
let n = 0;
const check = async (name, input, expect) => {
  const r = await verifyAttestation({ ...base, ...input });
  assert.equal(r.ok ? "ok" : r.reason, expect, name);
  console.log(`PASS ${name}`); n++;
  return r;
};

const good = await check("real attestation verifies", {}, "ok");
assert.equal(Buffer.from(good.publicKey).toString("hex"), f.publicKeyHex);
assert.equal(good.development, true);
await check("another app id is rejected", { appId: "ABCDE12345.mx.com.sloustudio.app" }, "wrong_app");
await check("another challenge is rejected", { clientDataHash: await hash("b3RoZXI") }, "nonce_mismatch");
await check("another key id is rejected", { keyId: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" }, "key_mismatch");
await check("development builds need opt-in", { allowDevelopment: false }, "wrong_environment");
await check("expired certificate is rejected", { now: new Date("2030-01-01T00:00:00Z") }, "certificate_expired");
const tampered = fromB64(f.attestation); tampered[tampered.length - 40] ^= 1;
await check("tampered authData is rejected", { attestation: tampered }, "nonce_mismatch");
await check("garbage is rejected", { attestation: new Uint8Array([1, 2, 3]) }, "bad_format");

// APNs provider token: ES256 over {alg, kid}.{iss, iat}, verifiable with the key's public half.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----`;
const jwt = await providerToken({ APNS_KEY: pem, APNS_KEY_ID: "KEY1234567", APNS_TEAM_ID: "TEAM123456" });
const [h, p, s] = jwt.split(".");
assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "KEY1234567" });
assert.equal(JSON.parse(Buffer.from(p, "base64url")).iss, "TEAM123456");
assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${p}`)));
console.log("PASS APNs provider token is a valid ES256 JWT"); n++;

console.log(`${n} passed`);
