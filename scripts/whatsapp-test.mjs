// Provider checks use fake credentials and never contact real recipients.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { apiEnabled, phoneCodeEnabled, sendWhatsAppCode, sendTemplate, verifyWhatsAppSignature } from "../worker/whatsapp.ts";

const env = { WHATSAPP_TOKEN: "test-token", WHATSAPP_PHONE_ID: "test-number", WHATSAPP_OTP_TEMPLATE: "studio_login", WHATSAPP_APP_SECRET: "test-secret" };
assert.equal(apiEnabled({}), false);
assert.equal(apiEnabled(env), true);
for (const key of ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_ID", "WHATSAPP_OTP_TEMPLATE"]) assert.equal(phoneCodeEnabled({ ...env, [key]: undefined }), false);
assert.equal(phoneCodeEnabled(env), true);
await assert.rejects(sendWhatsAppCode({}, "5512345678", "012345"), /whatsapp_auth_disabled/);
console.log("PASS phone login needs complete WhatsApp credentials and an authentication template");

const originalFetch = globalThis.fetch;
let request, response = new Response(JSON.stringify({ messages: [{ id: "wamid.test" }] }));
globalThis.fetch = async (url, init) => { request = { url, ...init, body: JSON.parse(init.body) }; return response.clone(); };
try {
  assert.equal(await sendWhatsAppCode(env, "5512345678", "012345"), "wamid.test");
  assert.equal(new URL(request.url).hostname, "graph.facebook.com");
  assert.equal(request.headers.Authorization, "Bearer test-token");
  assert.equal(request.body.to, "525512345678");
  assert.equal(request.body.messaging_product, "whatsapp");
  assert.equal(request.body.template.name, "studio_login");
  assert.equal(request.body.template.language.code, "es_MX");
  assert.equal(request.body.template.components[0].parameters[0].text, "012345");
  assert.equal(request.body.template.components[1].parameters[0].text, "012345");
  console.log("PASS authentication template carries the same code in body and copy button");
  await sendTemplate(env, "5512345678", { wa_template_name: "studio_offer", wa_language: "es_MX", wa_params: "name", body: "" }, { name: "Ana" });
  assert.equal(request.body.template.components[0].parameters[0].text, "Ana");
  await assert.rejects(sendTemplate(env, "5512345678", { wa_template_name: null }, {}), /template_not_approved/);
  console.log("PASS studio templates keep approved names, language and variables");
  for (const [status, body] of [[200, {}], [400, { error: { message: "provider error" } }], [429, {}]]) {
    response = new Response(JSON.stringify(body), { status });
    await assert.rejects(sendWhatsAppCode(env, "5512345678", "012345"), /whatsapp_http_/);
  }
  console.log("PASS rejected or unacknowledged deliveries fail instead of reporting a sent code");
} finally { globalThis.fetch = originalFetch; }

const body = '{"entry":[]}', signature = "sha256=" + createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex");
assert.equal(await verifyWhatsAppSignature(env, body, signature), true);
for (const value of [undefined, "garbage", "sha256=" + "0".repeat(64)]) assert.equal(await verifyWhatsAppSignature(env, body, value), false);
assert.equal(await verifyWhatsAppSignature(env, body + " ", signature), false);
assert.equal(await verifyWhatsAppSignature({}, body, signature), false);
console.log("PASS delivery receipts require a valid signature over the unchanged body");
console.log("ALL PASSED (5 WhatsApp provider checks)");
