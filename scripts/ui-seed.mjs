// Edge-case data for the visual audit (scripts/ui-audit.js), against a local server.
// Real data broke the payroll board ("Adicional" one letter per line) because the
// local data had no long texts. This adds the worst cases each screen should take:
// long names and reasons, big amounts, many classes in one day, an advance, a
// cancelled class, specific amounts, a long expense, a long product and a long
// package sold online.
// Usage: npm run dev (another terminal), then node scripts/ui-seed.mjs [baseUrl]
const BASE = process.argv[2] ?? "http://localhost:5173";
const run = Date.now().toString(36).slice(-4);
let cookie = "";
async function call(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { Origin: BASE, ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

await call("POST", "/auth/dev", { email: "admin@slou.test" });
const today = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10); // studio day (UTC-6)
const month = today.slice(0, 7);
// The longest reason the form takes (80).
const LONG = "Ajuste de pago: se le pagaron $400 porque cubrió la clase de la tarde y se quedó a limpiar los reformers".slice(0, 80);

// A teacher with the longest name allowed (40), every kind of class row, a long extra and an advance.
const t1 = await call("POST", "/admin/finance/teachers", { name: `María Fernanda de los Ángeles Soto ${run}`, scheme: "per_class_tiered" });
const k1 = await call("POST", "/admin/finance/classes", { teacherId: t1.id, date: today, time: "07:00", people: 2, payCents: 45000 });
await call("POST", `/admin/finance/classes/${k1.id}/pay`, { payCents: 45000, note: "Clase privada de rehabilitación con dos alumnas nuevas" });
await call("POST", "/admin/finance/classes", { teacherId: t1.id, date: today, time: "08:00", people: 0 });
await call("POST", "/admin/finance/classes", { teacherId: t1.id, date: today, time: "09:00", cancelled: true });
await call("POST", "/admin/finance/extras", { teacherId: t1.id, date: today, amountCents: 10000, concept: LONG });
await call("POST", "/admin/finance/extras", { teacherId: t1.id, date: today, amountCents: 99999999, concept: "Bono" });

// Many classes in one day, then paid more than owed (an advance in her favor).
const t2 = await call("POST", "/admin/finance/teachers", { name: `Dani ${run}`, scheme: "per_class_tiered" });
for (let h = 6; h <= 21; h++) await call("POST", "/admin/finance/classes", { teacherId: t2.id, date: today, time: `${String(h).padStart(2, "0")}:00`, people: h % 7 });
await call("POST", "/admin/finance/payments", { teacherId: t2.id, date: today, amountCents: 999999, method: "cash", paidFrom: "Cuenta personal de Montse" });

// A long expense in a long new category, with a big amount.
await call("POST", "/admin/finance/expenses", {
  category: `Remodelación del local nuevo y recepción ${run}`.slice(0, 40), concept: "Pago Daniel por la instalación eléctrica del segundo piso y materiales",
  period: month, spentOn: today, amountCents: 99999999, paidFrom: "SLOU",
});
// A new fixed cost with the longest name, in its own category, paid from the longest account.
await call("POST", "/admin/finance/expenses", {
  recurring: { name: `Mantenimiento mensual de reformers y equipo de pilates ${run}`.slice(0, 60) }, category: `Equipo y mantenimiento de reformers ${run}`.slice(0, 40),
  period: month, spentOn: today, amountCents: 99999999, paidFrom: `Cuenta personal de Montserrat Pineda ${run}`.slice(0, 40),
});

// A product and a customer with long names, and a sale of many of them.
const product = (await call("POST", "/staff/catalog", { name: `Calcetas antiderrapantes de algodón orgánico talla grande ${run}`.slice(0, 60), category: "merch", group: "Accesorios", priceCents: 12345, initialStock: 50 })).product;
const phone = `55${String(Date.now()).slice(-8)}`;
await call("POST", "/staff/customers", { firstName: "Ana Sofía Guadalupe", lastName: `Hernández de la Garza Villaseñor ${run}`, phone, email: `larga-${run}@slou.test`, marketingOptIn: true });
await call("POST", "/staff/sales", { saleId: crypto.randomUUID(), paymentMethod: "card", items: [{ productId: product.id, qty: 50 }] });

// A package sold online with the longest name and price (/sitio/comprar, /cuenta, its product page).
const pack = (await call("POST", "/staff/catalog", { name: `Paquete anual ilimitado con clases privadas y Koltin ${run}`.slice(0, 60), category: "other", priceCents: 9999999, package: { credits: null, days: 365 } })).product;
await call("PATCH", `/staff/catalog/${pack.id}`, { sellOnline: true, siteSection: "club", description: "Clases ilimitadas todo el año, con prioridad en la lista de espera y dos clases privadas al mes." });

// Ingresos → Facturación: a big invoice collected with no income (adds to the month), a
// long customer and concept still open, and a Front Desk day (the sale above).
const bankInv = await call("POST", "/admin/invoices", { issuedOn: today, period: month, customerId: "txc-koltin", subtotalCents: 1500000, concept: "Clases con un excedente en el depósito", uuid: crypto.randomUUID() });
await call("PATCH", `/admin/invoices/${bankInv.id}`, { paidOn: today, receivedCents: 1740000 });
const bigInv = await call("POST", "/admin/invoices", { issuedOn: today, period: month, customer: `Aplicaciones Gerontológicas y Bienestar Integral ${run}`, rfc: "AGE180417PU1", kind: "moral", subtotalCents: 99999999, sourceId: "src-koltin", concept: `Clases de pilates reformer para residentes del mes completo ${run}` });
await call("PATCH", `/admin/invoices/${bigInv.id}`, { paidOn: today });
await call("POST", "/admin/invoices", { issuedOn: today, period: month, customer: `Plataforma de bienestar corporativo con nombre larguísimo ${run}`, rfc: "FIT150101AB1", kind: "moral", retainsVat: true, subtotalCents: 87654321 });

// A TotalPass client past the 12 paid visits of the month, with the longest name, booked
// in one of today's classes: the home alert, her row in the class list and her profile.
const capName = `María Guadalupe Fernanda Villaseñor de la Garza ${run}`;
// Registered first (with a phone) so she is in Clientas, where her profile opens.
await call("POST", "/staff/customers", { firstName: "María Guadalupe Fernanda", lastName: `Villaseñor de la Garza ${run}`, phone: `55${String(Date.now()).slice(-8)}`, email: `tope-${run}@slou.test`, marketingOptIn: false });
await call("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: Array.from({ length: 14 }, (_, i) => ({ email: `tope-${run}@slou.test`, name: capName, phone: "", classDate: `${month}-01`, classTime: `${String(6 + i).padStart(2, "0")}:00`, className: "Pulse", status: "attended", payment: "totalpass" })) });
const capUser = (await call("GET", `/admin/finance/platforms?month=${month}`)).platforms.find((p) => p.key === "totalpass")?.people.find((x) => x.name === capName);
await call("POST", "/staff/classes/extra", { date: today, time: "21:30", teacherId: t2.id });
await call("POST", "/staff/bookings", { userId: capUser.id, date: today, time: "21:30", via: "totalpass" });
const capClass = "21:30";

// A client Fitune brought with no phone: she is in Clientas as «Sin teléfono».
await call("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: [{ email: `sintel-${run}@slou.test`, name: `Ximena Alejandra Bustamante Echeverría ${run}`, phone: "", classDate: `${month}-01`, classTime: "07:00", className: "Pulse", status: "attended", payment: "wellhub" }] });

// Last month's bank statement (the October 2026 BBVA one, moved to the month before this one):
// Comisiones de tarjeta with every card type, and its fee line in the month's sheet.
{
  const { readFileSync } = await import("node:fs");
  const prev = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1));
  const [y, m] = [prev.getUTCFullYear(), String(prev.getUTCMonth() + 1).padStart(2, "0")];
  const MON = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"][Number(m) - 1];
  const last = new Date(Date.UTC(y, Number(m), 0)).getUTCDate();
  const text = readFileSync(new URL("./fixtures/bbva-estado-2026-10.txt", import.meta.url), "utf8")
    .replace("DEL 01/10/2026 AL 31/10/2026", `DEL 01/${m}/${y} AL ${last}/${m}/${y}`).replace(/\/OCT/g, `/${MON}`).replace(/^31\//gm, `${String(last).padStart(2, "0")}/`);
  await call("POST", "/admin/finance/card", { text });
}

// Fitune's sales this month (web through Stripe, front desk by card and cash) and a
// Stripe rate, so Fitune's line shows card fees netted and its sheet has them.
{
  const post = (body) => fetch(`${BASE}/api/fitune/sales`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "chrome-extension://slou", Authorization: "Bearer dev-fitune-token" }, body: JSON.stringify(body) });
  const row = (n, day, channel, method, amountCents) => ({ id: `seed-${run}-${n}`, orderNumber: n, paidAt: `${month}-${day} 17:00:00`, channel, method, status: "paid", amountCents, product: "SLOU Membership 12 Clases Mensuales", customer: `Clienta ${n}` });
  await post({ from: `${month}-01`, to: today, rows: [row(1, "01", "website", "card", 351800), row(2, "01", "website", "card", 28000), row(3, "01", "pos", "card", 262500), row(4, "01", "pos", "cash", 95000)] });
  await call("PUT", "/admin/finance/fee-rates/stripe", { ratePpm: 36000, fixedCents: 300, source: "ui-seed" });
}

console.log(`ui-seed ${run}: listo (${today}). Paquete en línea: /staff/productos/${pack.id}. Tope de TotalPass en la clase de ${capClass ?? "—"}. Ahora corre uiAudit() en el navegador.`);
