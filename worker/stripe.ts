import { parseRules, rulesLabel, rulesTags } from "./package-rules";
import type { Hono } from "hono";
import type { AppEnv, Env } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { PRODUCT_SELECT, type ProductRow } from "./products";
import { USED_SQL } from "./bookings";
import { localToday } from "./util";

// Online package purchases with Stripe Checkout. The client picks a package,
// the Worker opens a Checkout session priced from D1, Stripe hosts the payment
// (card, Apple Pay, Google Pay) and posts a signed webhook; the webhook records
// the sale and the package the same way reception does (/staff/sales).
// Without both secrets the feature is off and "Comprar" keeps going to Fitune.

export const FITUNE_PRICING = "https://www.myfitune.io/slou-studio/pricing";
export const stripeOn = (env: Env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);

const CHECKOUT_MINUTES = 30; // Stripe's minimum; an abandoned First Time frees up quickly
const MIN_CENTS = 1000; // Stripe's minimum charge in MXN
const SIGNATURE_TOLERANCE_S = 300;
export const FEE_CATEGORY = "Comisiones Stripe";
const isFirstTime = (p: ProductRow) => JSON.parse(p.booking_rules).firstPurchaseOnly === true;

// Only the smoke test points the API elsewhere, and only at this machine.
const apiBase = (env: Env) =>
  env.STRIPE_API_BASE && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(env.STRIPE_API_BASE) ? env.STRIPE_API_BASE : "https://api.stripe.com";

class StripeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function stripeApi<T>(env: Env, method: "GET" | "POST", path: string, form?: Record<string, string>, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`${apiBase(env)}/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body) throw new StripeError(res.status, body?.error?.message ?? `stripe ${res.status}`);
  return body;
}

// Stripe-Signature: "t=<unix>,v1=<hex hmac>[,v1=…]" over "<t>.<raw body>".
export async function verifySignature(raw: string, header: string | undefined, secret: string, nowS = Math.floor(Date.now() / 1000)) {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.split("=", 2) as [string, string]);
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${raw}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  // Constant-time compare against every v1 (Stripe sends two while a secret rolls).
  return sigs.some((s) => s.length === expected.length && [...s].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}

// She already has (or is paying for) a First Time: it is sold once per person.
async function firstTimeTaken(env: Env, userId: string) {
  const row = await env.DB.prepare(
    `SELECT EXISTS (SELECT 1 FROM client_packages WHERE user_id = ?1 AND json_extract(booking_rules, '$.firstPurchaseOnly') = 1)
         OR EXISTS (SELECT 1 FROM online_orders o JOIN products p ON p.id = o.product_id
                    WHERE o.user_id = ?1 AND json_extract(COALESCE(o.package_terms, json_object('rules', json(p.booking_rules))), '$.rules.firstPurchaseOnly') = 1 AND o.status IN ('pending', 'paid')) AS taken`,
  ).bind(userId).first<{ taken: number }>();
  return row?.taken === 1;
}

const FOR_SALE = `${PRODUCT_SELECT} WHERE p.active = 1 AND p.sell_online = 1 AND p.package_days IS NOT NULL AND p.price_cents >= ${MIN_CENTS}`;

const packView = (p: ProductRow) => ({
  id: p.id, name: p.name, priceCents: p.price_cents, credits: p.package_credits, days: p.package_days,
  description: [p.description, rulesLabel(JSON.parse(p.booking_rules))].filter(Boolean).join(" · ") || null, bookingRules: JSON.parse(p.booking_rules), firstTime: isFirstTime(p),
});

const packSummary = (p: ProductRow) =>
  `${p.package_credits == null ? "Clases ilimitadas" : `${p.package_credits} ${p.package_credits === 1 ? "clase" : "clases"}`} · vigencia ${p.package_days} ${p.package_days === 1 ? "día" : "días"}`;

interface OrderRow {
  id: string; user_id: string; product_id: string; amount_cents: number; status: string;
  package_terms: string | null; payment_intent: string | null; fee_cents: number | null; sale_id: string | null;
}

interface CheckoutSession {
  id: string; url?: string; amount_total?: number | null; payment_status?: string; payment_intent?: string | null;
}

// The sale and the package, as reception records them: one transaction. The
// sale id is the session id, so a second delivery of the webhook collides on
// the primary key and changes nothing.
async function fulfil(env: Env, s: CheckoutSession) {
  const order = await env.DB.prepare("SELECT * FROM online_orders WHERE id = ?").bind(s.id).first<OrderRow>();
  if (!order) { console.warn("stripe: unknown checkout session", s.id); return; }
  if (!order.sale_id) {
    const p = await env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(order.product_id).first<ProductRow>();
    if (!p) { console.error("stripe: product gone", order.product_id); return; }
    const total = s.amount_total ?? order.amount_cents;
    const at = now(), today = localToday(env);
    const terms = order.package_terms ? JSON.parse(order.package_terms) as { days: number; credits: number | null } : { days: p.package_days ?? 1, credits: p.package_credits };
    const expires = new Date(Date.parse(`${today}T00:00:00Z`) + ((terms.days) - 1) * 86_400_000).toISOString().slice(0, 10);
    const db = env.DB;
    try {
      await db.batch([
        db.prepare("INSERT INTO sales (id, customer_id, staff_id, payment_method, total_cents, created_at) VALUES (?, ?, ?, 'stripe', ?, ?)")
          .bind(s.id, order.user_id, order.user_id, total, at),
        db.prepare("INSERT INTO sale_items (id, sale_id, product_id, name, category, unit_price_cents, unit_cost_cents, qty) VALUES (?, ?, ?, ?, ?, ?, ?, 1)")
          .bind(crypto.randomUUID(), s.id, p.id, p.name, p.category, total, p.cost_cents),
        db.prepare("INSERT INTO client_packages (id, user_id, source, name, credits_total, purchased_on, expires_on, sale_id, created_at, product_id, booking_rules) VALUES (?, ?, 'slou', ?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), order.user_id, p.name, terms.credits, today, expires, s.id, at, p.id, order.package_terms ? JSON.stringify(JSON.parse(order.package_terms).rules) : p.booking_rules),
        db.prepare("UPDATE online_orders SET status = 'paid', sale_id = ?, payment_intent = COALESCE(?, payment_intent), paid_at = ? WHERE id = ?")
          .bind(s.id, s.payment_intent ?? null, at, s.id),
      ]);
    } catch (err) {
      const raced = await db.prepare("SELECT 1 FROM sales WHERE id = ?").bind(s.id).first();
      if (!raced) throw err;
    }
  }
  // Retried on every delivery until it lands: Stripe resends while we answer 500.
  if (order.fee_cents == null) await recordFee(env, s.id);
}

// Stripe's fee (VAT included) becomes an expense, so the month's result is real.
async function recordFee(env: Env, orderId: string) {
  const order = await env.DB.prepare(
    "SELECT o.*, p.name AS product_name FROM online_orders o JOIN products p ON p.id = o.product_id WHERE o.id = ?",
  ).bind(orderId).first<OrderRow & { product_name: string }>();
  if (!order?.payment_intent || order.fee_cents != null) return;
  const pi = await stripeApi<{ latest_charge?: { balance_transaction?: { fee: number; fee_details?: { type: string; amount: number }[] } | null } | null }>(
    env, "GET", `/payment_intents/${encodeURIComponent(order.payment_intent)}?expand[]=latest_charge.balance_transaction`,
  );
  const bt = pi.latest_charge?.balance_transaction;
  if (!bt) return; // not settled yet (it is for cards); the next delivery tries again
  const vat = (bt.fee_details ?? []).filter((d) => d.type === "tax").reduce((n, d) => n + d.amount, 0);
  const today = localToday(env), db = env.DB;
  await db.batch([
    db.prepare("UPDATE online_orders SET fee_cents = ? WHERE id = ?").bind(bt.fee, order.id),
    ...(bt.fee > 0
      ? [db.prepare(
          `INSERT OR IGNORE INTO expenses (id, kind, category, concept, period, spent_on, amount_cents, paid_from, note, vat_cents, created_by, created_at)
           VALUES (?, 'variable', ?, ?, ?, ?, ?, 'Stripe', ?, ?, ?, ?)`,
        ).bind(`stripe-fee-${order.id}`, FEE_CATEGORY, `Comisión · ${order.product_name}`.slice(0, 80), today.slice(0, 7), today, bt.fee, order.id, vat || null, order.user_id, now())]
      : []),
  ]);
}

// Void an online sale after its money went back: the package goes away if she
// has not used it; if she has, it closes (no classes left) and keeps its history.
async function voidRefunded(env: Env, order: OrderRow, reason: string, by: string | null) {
  const db = env.DB, at = now();
  const used = await db.prepare(`SELECT 1 FROM client_packages p WHERE p.sale_id = ? AND ${USED_SQL()} > 0 LIMIT 1`).bind(order.sale_id).first();
  await db.batch([
    db.prepare("UPDATE sales SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ? AND voided_at IS NULL").bind(at, by, reason, order.sale_id),
    used
      ? db.prepare(`UPDATE client_packages SET credits_total = ${USED_SQL("client_packages")} WHERE sale_id = ?`).bind(order.sale_id)
      : db.prepare("DELETE FROM client_packages WHERE sale_id = ?").bind(order.sale_id),
    db.prepare("UPDATE online_orders SET status = 'refunded', refunded_at = ? WHERE id = ?").bind(at, order.id),
  ]);
  return { packageKept: !!used };
}

export async function onlineSaleUsed(env: Env, saleId: string) {
  return !!(await env.DB.prepare(`SELECT 1 FROM client_packages p WHERE p.sale_id = ? AND ${USED_SQL()} > 0 LIMIT 1`).bind(saleId).first());
}

export function registerStripeRoutes(app: Hono<AppEnv>) {
  // What she can buy online. Off: the Fitune page, as before.
  app.get("/me/packages/for-sale", requireRole("customer"), async (c) => {
    if (!stripeOn(c.env)) return c.json({ enabled: false, url: FITUNE_PRICING, recommendedId: null, packages: [] });
    const userId = c.get("user").id;
    const since90 = new Date(Date.parse(`${localToday(c.env)}T12:00:00Z`) - 90 * 86_400_000).toISOString().slice(0, 10);
    const [{ results }, taken, recentRes, popularRes] = await Promise.all([
      c.env.DB.prepare(`${FOR_SALE} ORDER BY p.sort, p.name`).all<ProductRow>(),
      firstTimeTaken(c.env, userId),
      c.env.DB.prepare(
        `SELECT COALESCE(cp.product_id, pr.id) AS productId
         FROM client_packages cp
         LEFT JOIN products pr ON LOWER(TRIM(pr.name)) = LOWER(TRIM(cp.name)) AND pr.package_days IS NOT NULL
         WHERE cp.user_id = ?
         ORDER BY COALESCE(cp.purchased_on, cp.created_at) DESC, cp.id DESC LIMIT 5`,
      ).bind(userId).all<{ productId: string | null }>(),
      c.env.DB.prepare(
        `SELECT product_id AS productId, COUNT(*) AS n FROM client_packages
         WHERE product_id IS NOT NULL AND COALESCE(purchased_on, created_at) >= ? GROUP BY product_id`,
      ).bind(since90).all<{ productId: string; n: number }>(),
    ]);
    const available = results.filter((p) => !(taken && isFirstTime(p)));
    const availableIds = new Set(available.map((p) => p.id));
    const recommendedId = recentRes.results.map((r) => r.productId).find((id): id is string => !!id && availableIds.has(id)) ?? null;

    // Reference single-class drop-in price (only non-firstTime 1-class pack).
    const singleDropIns = results.filter((p) => p.package_credits === 1 && !isFirstTime(p)).map((p) => p.price_cents);
    const singleClassCents = singleDropIns.length ? Math.min(...singleDropIns) : null;

    // Determine best per-class value and most popular multi-class package.
    const multiPacks = available.filter((p) => !isFirstTime(p) && p.package_credits != null && p.package_credits > 1);
    const perClassPrices = multiPacks.map((p) => ({ id: p.id, per: Math.round(p.price_cents / p.package_credits!) }));
    const minPer = perClassPrices.length ? Math.min(...perClassPrices.map((x) => x.per)) : null;
    const maxPer = perClassPrices.length ? Math.max(...perClassPrices.map((x) => x.per)) : null;
    const bestValueId = minPer != null && maxPer != null && minPer < maxPer
      ? perClassPrices.find((x) => x.per === minPer)?.id ?? null
      : null;

    const popCounts = new Map(popularRes.results.map((r) => [r.productId, r.n]));
    const popularCandidate = multiPacks
      .map((p) => ({ id: p.id, n: popCounts.get(p.id) ?? 0 }))
      .sort((a, b) => b.n - a.n)[0];
    const popularId = popularCandidate && popularCandidate.n >= 3
      ? popularCandidate.id
      : multiPacks.length >= 3
        ? multiPacks[Math.floor(multiPacks.length / 2)]?.id ?? null
        : null;

    const packages = available.map((p) => {
      const base = packView(p);
      const parsed = parseRules(p.booking_rules);
      const pricePerClassCents = p.package_credits && p.package_credits > 0 ? Math.round(p.price_cents / p.package_credits) : null;
      const rawSavings = singleClassCents && pricePerClassCents && p.package_credits && p.package_credits > 1 && pricePerClassCents < singleClassCents
        ? Math.round((1 - pricePerClassCents / singleClassCents) * 100)
        : null;
      const savingsPct = rawSavings != null && rawSavings >= 5 ? rawSavings : null;
      const badge = base.firstTime
        ? "Primera vez"
        : p.id === recommendedId
          ? "Tu paquete habitual"
          : p.id === popularId
            ? "Más popular"
            : p.id === bestValueId
              ? "Mejor precio"
              : null;
      return {
        ...base,
        pricePerClassCents,
        savingsPct,
        badge,
        rulesTags: rulesTags(parsed, p.package_days),
      };
    });
    return c.json({ enabled: true, url: null, recommendedId, packages });
  });

  // Opens a Checkout session. The price comes from D1, never from the client.
  app.post("/me/checkout", requireRole("customer"), async (c) => {
    if (!stripeOn(c.env)) return c.json({ error: "online_sales_off", url: FITUNE_PRICING }, 409);
    const user = c.get("user");
    const b = await c.req.json<{ productId?: unknown; from?: unknown }>().catch(() => ({}) as { productId?: unknown; from?: unknown });
    const p = typeof b.productId === "string" ? await c.env.DB.prepare(`${FOR_SALE} AND p.id = ?`).bind(b.productId).first<ProductRow>() : null;
    if (!p) return c.json({ error: "product_not_for_sale" }, 404);
    const db = c.env.DB;
    if (isFirstTime(p)) {
      if (await firstTimeTaken(c.env, user.id)) return c.json({ error: "first_time_used" }, 409);
      // A First Time she left open in another tab closes, so only one can be paid.
      const { results: open } = await db.prepare(
        "SELECT o.id FROM online_orders o JOIN products p ON p.id = o.product_id WHERE o.user_id = ? AND o.status = 'open' AND json_extract(COALESCE(o.package_terms, json_object('rules', json(p.booking_rules))), '$.rules.firstPurchaseOnly') = 1",
      ).bind(user.id).all<{ id: string }>();
      for (const o of open) {
        try {
          await stripeApi(c.env, "POST", `/checkout/sessions/${encodeURIComponent(o.id)}/expire`, {});
          await db.prepare("UPDATE online_orders SET status = 'expired' WHERE id = ? AND status = 'open'").bind(o.id).run();
        } catch {
          // Already completed or expired: the webhook says which.
          if (await firstTimeTaken(c.env, user.id)) return c.json({ error: "first_time_used" }, 409);
        }
      }
    }

    const origin = new URL(c.req.url).origin;
    // The app opens Checkout in Safari's sheet: it comes back to a page that says "done", not to the web account.
    const back = b.from === "app" ? `${origin}/compra` : b.from === "site" ? `${origin}/sitio/comprar` : `${origin}/cuenta`;
    const email = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(user.email) ? user.email : null;
    let session: CheckoutSession;
    try {
      session = await stripeApi<CheckoutSession>(c.env, "POST", "/checkout/sessions", {
        mode: "payment",
        locale: "es-419",
        client_reference_id: user.id,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "mxn",
        "line_items[0][price_data][unit_amount]": String(p.price_cents),
        "line_items[0][price_data][product_data][name]": p.name,
        "line_items[0][price_data][product_data][description]": packSummary(p),
        "metadata[userId]": user.id,
        "metadata[productId]": p.id,
        "payment_intent_data[description]": p.name,
        "payment_intent_data[metadata][userId]": user.id,
        "payment_intent_data[metadata][productId]": p.id,
        expires_at: String(Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60),
        success_url: `${back}?compra=ok`,
        cancel_url: `${back}?compra=cancelada`,
        ...(email ? { customer_email: email } : {}),
      });
    } catch (err) {
      console.error("stripe checkout", err);
      return c.json({ error: "payment_provider_error" }, 502);
    }
    if (!session.url) return c.json({ error: "payment_provider_error" }, 502);
    await db.prepare("INSERT INTO online_orders (id, user_id, product_id, amount_cents, status, created_at, package_terms) VALUES (?, ?, ?, ?, 'open', ?, ?)")
      .bind(session.id, user.id, p.id, p.price_cents, now(), JSON.stringify({ days: p.package_days, credits: p.package_credits, rules: JSON.parse(p.booking_rules) })).run();
    return c.json({ url: session.url });
  });

  // Stripe's events. No session or Origin: the signature is the check.
  app.post("/stripe/webhook", async (c) => {
    if (!stripeOn(c.env)) return c.json({ error: "not_found" }, 404);
    const raw = await c.req.text();
    if (!(await verifySignature(raw, c.req.header("Stripe-Signature"), c.env.STRIPE_WEBHOOK_SECRET!))) return c.json({ error: "bad_signature" }, 400);
    const event = JSON.parse(raw) as { type: string; data: { object: Record<string, unknown> } };
    const obj = event.data?.object ?? {};
    const db = c.env.DB;
    switch (event.type) {
      case "checkout.session.completed": {
        const s = obj as unknown as CheckoutSession;
        if (s.payment_status === "paid" || s.payment_status === "no_payment_required") await fulfil(c.env, s);
        // OXXO / SPEI: the voucher exists, the money comes hours later.
        else await db.prepare("UPDATE online_orders SET status = 'pending', payment_intent = COALESCE(?, payment_intent) WHERE id = ? AND status = 'open'")
          .bind(s.payment_intent ?? null, s.id).run();
        break;
      }
      case "checkout.session.async_payment_succeeded":
        await fulfil(c.env, obj as unknown as CheckoutSession);
        break;
      case "checkout.session.async_payment_failed":
        await db.prepare("UPDATE online_orders SET status = 'failed' WHERE id = ? AND status IN ('open', 'pending')").bind(obj.id).run();
        break;
      case "checkout.session.expired":
        await db.prepare("UPDATE online_orders SET status = 'expired' WHERE id = ? AND status = 'open'").bind(obj.id).run();
        break;
      case "charge.refunded": {
        // A full refund made in Stripe's dashboard voids the sale here too.
        // Ours (below) already marked the order refunded, so this is a no-op then.
        const ch = obj as { payment_intent?: string; amount?: number; amount_refunded?: number };
        if (!ch.payment_intent || ch.amount_refunded !== ch.amount) break;
        const order = await db.prepare("SELECT * FROM online_orders WHERE payment_intent = ? AND status = 'paid'").bind(ch.payment_intent).first<OrderRow>();
        if (order?.sale_id) await voidRefunded(c.env, order, "Reembolso hecho en Stripe", null);
        break;
      }
    }
    return c.json({ received: true });
  });

  // Refund from the sale in admin: Stripe first, so a failed refund changes nothing here.
  app.post("/admin/sales/:id/refund", requireRole("admin"), async (c) => {
    if (!stripeOn(c.env)) return c.json({ error: "online_sales_off" }, 409);
    const b = await c.req.json<{ reason?: string; confirmUsed?: boolean }>().catch(() => ({}) as { reason?: string; confirmUsed?: boolean });
    const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 200) : "";
    if (!reason) return c.json({ error: "note_required" }, 400);
    const db = c.env.DB;
    const order = await db.prepare("SELECT o.* FROM online_orders o WHERE o.sale_id = ?").bind(c.req.param("id")).first<OrderRow>();
    if (!order) return c.json({ error: "not_online_sale" }, 404);
    const sale = await db.prepare("SELECT voided_at FROM sales WHERE id = ?").bind(order.sale_id).first<{ voided_at: string | null }>();
    if (order.status === "refunded" || sale?.voided_at) return c.json({ error: "already_voided" }, 409);
    if (!order.payment_intent) return c.json({ error: "payment_provider_error" }, 502);
    if ((await onlineSaleUsed(c.env, order.sale_id!)) && !b.confirmUsed) return c.json({ error: "package_already_used" }, 409);
    try {
      await stripeApi(c.env, "POST", "/refunds", { payment_intent: order.payment_intent, reason: "requested_by_customer", "metadata[saleId]": order.sale_id! }, `refund-${order.id}`);
    } catch (err) {
      console.error("stripe refund", err);
      return c.json({ error: "payment_provider_error" }, 502);
    }
    const r = await voidRefunded(c.env, order, `Reembolso: ${reason}`, c.get("user").id);
    return c.json({ ok: true, ...r });
  });
}
