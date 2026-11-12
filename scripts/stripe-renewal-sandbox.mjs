// Uses Stripe's real sandbox, never a live account or an existing customer.
// STRIPE_SANDBOX_KEY_FILE=/path/to/key node scripts/stripe-renewal-sandbox.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const key = readFileSync(process.env.STRIPE_SANDBOX_KEY_FILE ?? "", "utf8").trim();
assert.ok(key.startsWith("sk_test_"), "A Stripe sandbox secret key is required");
const day = 86_400;
const plans = [
  { slug: "membership", name: "SLOU Membership", amount: 351_800 },
  { slug: "morning", name: "SLOU Morning", amount: 262_500 },
];

async function stripe(path, form, idempotencyKey) {
  const res = await fetch("https://api.stripe.com/v1/" + path, {
    method: form ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json();
  assert.ok(res.ok, `${path.split("?")[0]}: ${res.status} ${data.error?.code ?? ""} ${data.error?.param ?? ""}`);
  assert.notEqual(data.livemode, true);
  return data;
}

async function eventually(read, matches) {
  for (let i = 0; i < 50; i++) {
    const value = await read();
    if (matches(value)) return value;
    await delay(2500);
  }
  throw new Error("Timed out waiting for Stripe to process the simulation");
}

async function testPlan(plan) {
  const productKey = `slou-${plan.slug}`;
  const lookup = `${productKey}-mxn-${plan.amount}-31d`;
  const found = await stripe("prices?" + new URLSearchParams({ "lookup_keys[]": lookup }));
  const price = found.data[0] ?? await stripe("prices", {
    currency: "mxn",
    unit_amount: String(plan.amount),
    "recurring[interval]": "day",
    "recurring[interval_count]": "31",
    "product_data[name]": plan.name,
    lookup_key: lookup,
  }, lookup);
  assert.equal(price.active, true);
  assert.equal(price.currency, "mxn");
  assert.equal(price.unit_amount, plan.amount);
  assert.equal(price.recurring.interval, "day");
  assert.equal(price.recurring.interval_count, 31);
  console.log(`PASS sandbox price: ${plan.name} · MXN ${plan.amount / 100} · every 31 days`);

  const start = Math.floor(Date.now() / 1000);
  const clock = await stripe("test_helpers/test_clocks", {
    frozen_time: String(start), name: `SLOU QA — ${plan.name}`,
  });
  const customer = await stripe("customers", { test_clock: clock.id, name: "SLOU QA" });
  const method = await stripe("payment_methods/pm_card_visa/attach", { customer: customer.id });
  const sub = await stripe("subscriptions", {
    customer: customer.id,
    "items[0][price]": price.id,
    default_payment_method: method.id,
    collection_method: "charge_automatically",
    payment_behavior: "error_if_incomplete",
  });
  assert.equal(sub.status, "active");
  const checkInvoice = async (invoice, reason, from) => {
    assert.equal(invoice.status, "paid");
    assert.equal(invoice.billing_reason, reason);
    assert.equal(invoice.amount_paid, plan.amount);
    assert.equal(invoice.currency, "mxn");
    assert.equal(invoice.parent.subscription_details.subscription, sub.id);
    assert.equal(invoice.lines.data.length, 1);
    const [line] = invoice.lines.data;
    assert.equal(line.pricing.price_details.price, price.id);
    assert.deepEqual(line.period, { start: from, end: from + 31 * day });
    const payments = await stripe(`invoice_payments?invoice=${invoice.id}`);
    assert.equal(payments.data.length, 1);
    const [payment] = payments.data;
    assert.equal(payment.status, "paid");
    assert.equal(payment.payment.type, "payment_intent");
    assert.match(payment.payment.payment_intent, /^pi_/);
  };
  await checkInvoice(await stripe(`invoices/${sub.latest_invoice}`), "subscription_create", start);

  async function advance(to) {
    await stripe(`test_helpers/test_clocks/${clock.id}/advance`, { frozen_time: String(to) });
    await eventually(() => stripe(`test_helpers/test_clocks/${clock.id}`),
      (c) => c.status === "ready" && c.frozen_time === to);
  }
  await advance(start + 31 * day + 3601);
  const invoices = () => stripe(`invoices?subscription=${sub.id}`);
  const renewed = await eventually(invoices, (i) =>
    i.data.some((inv) => inv.billing_reason === "subscription_cycle" && inv.status === "paid"));
  assert.equal(renewed.data.length, 2);
  await checkInvoice(renewed.data.find((inv) => inv.billing_reason === "subscription_cycle"), "subscription_cycle", start + 31 * day);
  console.log(`PASS paid first invoice and automatic renewal: ${plan.name}`);

  const scheduled = await stripe(`subscriptions/${sub.id}`, { cancel_at_period_end: "true" });
  assert.equal(scheduled.status, "active");
  assert.equal(scheduled.cancel_at, start + 62 * day);
  await advance(start + 62 * day + 3601);
  assert.equal((await stripe(`subscriptions/${sub.id}`)).status, "canceled");
  assert.equal((await invoices()).data.length, 2);
  console.log(`PASS cancel at period end with no third invoice: ${plan.name}`);
}

assert.equal((await stripe("account")).id, "acct_1UaViMBKvwNl9tJb", "Use the SLOU Studio sandbox");
const outcomes = await Promise.allSettled(plans.map(testPlan));
for (const result of outcomes) if (result.status === "rejected") {
  console.error(result.reason.message);
  process.exitCode = 1;
}
