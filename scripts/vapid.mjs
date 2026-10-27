// Generates the VAPID key pair for class reminders (Web Push).
//   node scripts/vapid.mjs --dev    writes a local test key into .dev.vars
//   node scripts/vapid.mjs --prod   stores a new key as the production secret
//                                   (runs `wrangler secret put`; the key never prints)
import { webcrypto } from "node:crypto";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";

const { privateKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { kty, crv, d, x, y } = await webcrypto.subtle.exportKey("jwk", privateKey);
const jwk = JSON.stringify({ kty, crv, d, x, y });

if (process.argv.includes("--dev")) {
  if (existsSync(".dev.vars") && readFileSync(".dev.vars", "utf8").includes("VAPID_PRIVATE_JWK")) {
    console.log(".dev.vars already has VAPID_PRIVATE_JWK; nothing changed.");
  } else {
    appendFileSync(".dev.vars", `\nVAPID_PRIVATE_JWK='${jwk}'\n`);
    console.log("Local test key added to .dev.vars.");
  }
} else if (process.argv.includes("--prod")) {
  const r = spawnSync("npx", ["wrangler", "secret", "put", "VAPID_PRIVATE_JWK"], { input: jwk, stdio: ["pipe", "inherit", "inherit"] });
  process.exit(r.status ?? 1);
} else {
  console.log("Use --dev or --prod.");
}
