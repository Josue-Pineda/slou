// Saves real responses from a running local server as fixtures for the iOS
// contract tests (ios/SLOUTests/Fixtures): every endpoint the app decodes, as
// the server sends it today. If the API changes shape, the Swift tests that
// decode these files fail before the app does. Run after `npm run smoke` (it
// seeds classes, posts and payroll): node scripts/ios-fixtures.mjs [baseUrl]
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:5173";
const OUT = new URL("../ios/SLOUTests/Fixtures/", import.meta.url);
const run = Date.now().toString(36);

function client() {
  let cookie = "";
  return async (method, path, body) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { Origin: BASE, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
}

mkdirSync(OUT, { recursive: true });
const saved = [];
const save = (name, json) => { writeFileSync(new URL(`${name}.json`, OUT), JSON.stringify(json, null, 2) + "\n"); saved.push(name); return json; };

const admin = client(), customer = client(), coder = client();
await admin("POST", "/auth/dev", { email: "admin@slou.test" });
save("config", await customer("GET", "/config"));

// A customer with a class booked by reception, so her schedule is not empty.
const phone = `55${String(Date.now()).slice(-8)}`;
await customer("POST", "/register", { firstName: "Fixture", lastName: run, phone, email: `fixture-${run}@slou.test`, privacyAccepted: true, marketingOptIn: false });
const me = save("me", await customer("GET", "/me"));
const agenda = save("agenda", await admin("GET", "/staff/bookings/agenda"));
const next = agenda.classes.find((k) => !k.started && k.bookings.filter((b) => b.status !== "waitlist").length < agenda.beds);
if (!next) throw new Error("no upcoming class with a free bed: run npm run smoke first");
await admin("POST", "/staff/bookings", { publicId: me.user?.publicId ?? me.publicId, date: next.date, time: next.time, via: "courtesy" });
save("schedule", await customer("GET", "/me/schedule"));
save("stats", await customer("GET", "/me/stats"));
const posts = save("posts", await customer("GET", "/community/posts"));
if (posts.posts?.[0]) save("post-thread", await customer("GET", `/community/posts/${posts.posts[0].id}`));

// Sign-in with an email code (dev prints the code and returns it).
const email = `code-${run}@slou.test`;
const sent = save("code-sent", await coder("POST", "/auth/code/send", { channel: "email", to: email }));
save("sign-in", await coder("POST", "/auth/code/verify", { channel: "email", to: email, code: sent.devCode }));

// Staff side.
save("staff-home", await admin("GET", "/staff/home"));
save("products", await admin("GET", "/staff/products"));
save("classes-day", await admin("GET", `/staff/classes/day?date=${next.date}`));
save("roster", await admin("GET", `/staff/bookings/roster?date=${next.date}&time=${encodeURIComponent(next.time)}`));
const search = save("search", await admin("GET", `/staff/search?q=${encodeURIComponent("Fixture")}`));
save("profile", await admin("GET", `/staff/customers/${search.members[0].id}/profile`));
save("recovery", await admin("POST", "/staff/recovery", { publicId: search.members[0].publicId }));
save("reports", await admin("GET", "/staff/community/reports"));
save("payroll-week", await admin("GET", "/admin/finance/payroll"));
save("payroll-month", await admin("GET", "/admin/finance/teachers"));
save("finance-summary", await admin("GET", "/admin/finance/summary"));
save("expenses", await admin("GET", "/admin/finance/expenses"));
save("income", await admin("GET", "/admin/finance/income"));
save("catalog", await admin("GET", "/staff/catalog"));

// Comprar paquete: one package sold online (needs the Stripe secrets of .dev.vars).
const online = await admin("POST", "/staff/catalog", { name: `Fixture 4 clases ${run}`, category: "other", priceCents: 90000, package: { credits: 4, days: 30 } });
await admin("PATCH", `/staff/catalog/${online.product.id}`, { sellOnline: true });
save("packages-for-sale", await customer("GET", "/me/packages/for-sale"));

console.log(`saved ${saved.length} fixtures: ${saved.join(", ")}`);
