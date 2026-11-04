import type { Env } from "./env";

// The one place that knows how a WhatsApp message leaves the app.
// Option A (today): a wa.me link opened on the studio's iPad/phone, sent by a person.
// Option B (later): the WhatsApp Cloud API, once WHATSAPP_TOKEN and WHATSAPP_PHONE_ID
// are set and each template is approved by Meta (wa_template_name + wa_params).

const GRAPH = "https://graph.facebook.com/v21.0";

export const apiEnabled = (env: Env) => !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID);
export const phoneCodeEnabled = (env: Env) => apiEnabled(env) && !!env.WHATSAPP_OTP_TEMPLATE;

// Authentication and studio messages share one provider boundary.
async function send(env: Env, phone: string, template: unknown) {
  if (!apiEnabled(env)) throw new Error("whatsapp_api_disabled");
  const res = await fetch(`${GRAPH}/${env.WHATSAPP_PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: `52${phone}`, type: "template", template }),
  });
  const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[] };
  if (!res.ok || !data.messages?.[0]?.id) throw new Error(`whatsapp_http_${res.status}`);
  return data.messages[0].id;
}

export async function sendWhatsAppCode(env: Env, phone: string, code: string) {
  if (!phoneCodeEnabled(env)) throw new Error("whatsapp_auth_disabled");
  return send(env, phone, {
    name: env.WHATSAPP_OTP_TEMPLATE, language: { code: "es_MX" },
    components: [
      { type: "body", parameters: [{ type: "text", text: code }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
    ],
  });
}

// Authenticate the raw payload before trusting delivery receipts.
export async function verifyWhatsAppSignature(env: Env, body: string, signature?: string) {
  if (!env.WHATSAPP_APP_SECRET || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WHATSAPP_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.slice(7).match(/../g)!, (hex) => parseInt(hex, 16));
  return crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(body));
}

// Mexican 10-digit number → link that opens a chat with the text ready to send.
export const waLink = (phone: string, text: string) => `https://wa.me/52${phone}?text=${encodeURIComponent(text)}`;

export function render(body: string, vars: Record<string, string>) {
  return body.replace(/\{(\w+)\}/g, (all, k: string) => vars[k] ?? all);
}

export interface TemplateRow { key: string; body: string; wa_template_name: string | null; wa_params: string | null; wa_language: string }

// Sends an approved template through the Cloud API. Returns Meta's message id.
export async function sendTemplate(env: Env, phone: string, t: TemplateRow, vars: Record<string, string>) {
  if (!apiEnabled(env)) throw new Error("whatsapp_api_disabled");
  if (!t.wa_template_name) throw new Error("template_not_approved");
  const params = (t.wa_params ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return send(env, phone, {
    name: t.wa_template_name,
    language: { code: t.wa_language },
    components: params.length ? [{ type: "body", parameters: params.map((p) => ({ type: "text", text: vars[p] ?? "" })) }] : [],
  });
}
