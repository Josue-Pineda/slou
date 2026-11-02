import type { Env } from "./env";

// A binding alone must not expose email login before a sender is configured.
export function emailCodeEnabled(env: Env): boolean {
  return !!(env.EMAIL && env.MAIL_FROM?.trim());
}

export async function sendEmailCode(env: Env, to: string, code: string, minutes: number) {
  if (!emailCodeEnabled(env)) throw new Error("email_not_configured");
  const studio = env.STUDIO_NAME.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  await env.EMAIL!.send({
    from: { email: env.MAIL_FROM!.trim(), name: env.STUDIO_NAME }, to,
    subject: `${code} es tu código para entrar a ${env.STUDIO_NAME}`,
    text: `Tu código para entrar a ${env.STUDIO_NAME} es ${code}.\n\nVence en ${minutes} minutos. Si no lo pediste, ignora este correo.`,
    html: `<p>Tu código para entrar a ${studio} es</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Vence en ${minutes} minutos. Si no lo pediste, ignora este correo.</p>`,
  });
}
