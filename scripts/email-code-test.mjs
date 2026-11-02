// Provider boundary checks; no network calls or real email recipients.
import assert from "node:assert/strict";
import { emailCodeEnabled, sendEmailCode } from "../worker/email.ts";

let message;
const env = { STUDIO_NAME: "SLOU <Studio>", MAIL_FROM: " acceso@slou.example ", EMAIL: {
  async send(value) { message = value; return { messageId: "local-test" }; },
} };
assert.equal(emailCodeEnabled(env), true);
assert.equal(emailCodeEnabled({ ...env, MAIL_FROM: undefined }), false);
assert.equal(emailCodeEnabled({ ...env, MAIL_FROM: "  " }), false);
assert.equal(emailCodeEnabled({ ...env, EMAIL: undefined }), false);
await assert.rejects(sendEmailCode({ ...env, EMAIL: undefined }, "client@example.com", "012345", 10), /email_not_configured/);
await sendEmailCode(env, "client@example.com", "012345", 10);
assert.deepEqual(message.from, { email: "acceso@slou.example", name: "SLOU <Studio>" });
assert.equal(message.to, "client@example.com");
assert.match(message.subject, /^012345 es tu código/);
assert.match(message.text, /012345/);
assert.match(message.text, /Vence en 10 minutos/);
assert.match(message.html, /SLOU &lt;Studio&gt;/);
assert.match(message.html, /012345/);
const failure = Object.assign(new Error("Daily limit exceeded"), { code: "E_DAILY_LIMIT_EXCEEDED" });
await assert.rejects(sendEmailCode({ ...env, EMAIL: { async send() { throw failure; } } }, "client@example.com", "012345", 10), (e) => e === failure);
console.log("PASS email availability requires binding and sender");
console.log("PASS Cloudflare receives sender, recipient and code with expiry");
console.log("PASS HTML escapes the studio name and codes retain leading zeroes");
console.log("PASS provider failures propagate to the route's send_failed cleanup");
