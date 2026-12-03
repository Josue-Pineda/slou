// End-to-end check of the business rules against a running local server.
// Usage: npm run dev (in another terminal), then npm run smoke [baseUrl]
import { createServer } from "node:http";
import { createHmac } from "node:crypto";

const BASE = process.argv[2] ?? "http://localhost:5173";
const run = Date.now().toString(36);
let failures = 0;

function client() {
  let cookie = "";
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: {
        Origin: BASE,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  call.cookie = () => cookie; // for requests that are not JSON (photo uploads)
  return call;
}

function check(name, cond, detail) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  → ${JSON.stringify(detail)?.slice(0, 600)}`}`);
  if (!cond) failures++;
}

const id = () => crypto.randomUUID();
const staffLogin = async (c, email) => c("POST", "/auth/dev", { email });
const phoneSeed = String(Date.now()).slice(-7);
const phone = (n) => `55${phoneSeed}${n}`;
const register = (c, overrides = {}) =>
  c("POST", "/register", {
    firstName: "Ana", lastName: "López", phone: phone(1), email: `ana-${run}@slou.test`,
    privacyAccepted: true, marketingOptIn: false, ...overrides,
  });

const admin = client(), staff = client(), ana = client(), anon = client(), thief = client(), newPhone = client();
const staffEmail = `recepcion-${run}@slou.test`;

const cfg = await anon("GET", "/config");
check("config exposes dev login on localhost", cfg.body?.devLogin === true && cfg.body.stampsPerReward === 8, cfg.body);

const adminRes = await staffLogin(admin, "admin@slou.test");
check("ADMIN_EMAILS grants admin", adminRes.body?.user?.role === "admin", adminRes.body);

// ---------- catalog ----------
const mk = async (body) => (await admin("POST", "/staff/catalog", body)).body?.product;
const verde = await mk({ name: `Verde ${run}`, category: "smoothie", priceCents: 8500 });
const mango = await mk({ name: `Mango ${run}`, category: "smoothie", priceCents: 9000 });
const playera = await mk({ name: `Playera ${run} M`, category: "merch", group: "Ropa", priceCents: 45000, costCents: 20000, initialStock: 5 });
check("smoothie earns stamps, no stock", verde?.earnsStamp === true && verde.trackStock === false, verde);
check("merch tracks stock with initial count", playera?.earnsStamp === false && playera.trackStock === true && playera.stock === 5, playera);
const badPrice = await admin("POST", "/staff/catalog", { name: "x", category: "smoothie", priceCents: -1 });
check("negative price rejected", badPrice.status === 400, badPrice);
const custProducts = await anon("GET", "/staff/products");
check("product list needs staff", custProducts.status === 401, custProducts);

// ---------- registration ----------
const menu = await anon("GET", "/menu");
check("public menu lists smoothies only", menu.body?.smoothies?.some((s) => s.id === verde.id) && !menu.body.smoothies.some((s) => s.id === playera.id), menu.body);
const noPrivacy = await register(anon, { privacyAccepted: false });
check("registration requires privacy consent", noPrivacy.status === 400 && noPrivacy.body?.error === "privacy_required", noPrivacy);
const badPhone = await register(anon, { phone: "55 1234" });
check("short phone rejected", badPhone.status === 400 && badPhone.body?.error === "invalid_phone", badPhone);
const badBday = await register(anon, { birthday: "02-30" });
check("impossible birthday rejected", badBday.status === 400 && badBday.body?.error === "invalid_birthday", badBday);

const reg = await register(ana, { phone: `+52 1 ${phone(1)}`, birthday: "03-14", favoriteProductId: mango.id, referralSource: "instagram" });
const anaUser = reg.body?.user;
check("registration creates a customer card", reg.status === 200 && anaUser?.role === "customer", reg);
const dup = await register(thief, { phone: phone(1), email: `otra-${run}@slou.test` });
check("same phone cannot take the card", dup.status === 409 && dup.body?.error === "phone_taken", dup);
const dupEmail = await register(thief, { phone: phone(3), email: `ANA-${run}@slou.test` });
check("same email (any case) cannot open a second card", dupEmail.status === 409 && dupEmail.body?.error === "email_taken", dupEmail);
check("failed duplicates get no session", (await thief("GET", "/me")).status === 401);

// ---------- staff ----------
check("dev login refused for non-staff email", (await staffLogin(staff, staffEmail)).body?.error === "not_staff");
await admin("POST", "/admin/staff", { email: staffEmail.toUpperCase() });
const staffRes = await staffLogin(staff, staffEmail);
check("admin can authorize staff", staffRes.body?.user?.role === "staff", staffRes.body);
const staffCard = client();
const staffCardReg = await register(staffCard, { firstName: "Recepción", phone: phone(2), email: staffEmail });
check("form sign-up with a staff email stays customer", staffCardReg.body?.user?.role === "customer", staffCardReg.body);

const lookup = await staff("GET", `/staff/member/${anaUser.publicId}`);
check("staff sees only the last 4 phone digits", lookup.body?.member?.phoneLast4 === phone(1).slice(-4) && !JSON.stringify(lookup.body).includes(phone(1)), lookup.body);

// ---------- sales ----------
const sell = (c, body) => c("POST", "/staff/sales", { saleId: id(), ...body });
const custSale = await sell(ana, { items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" });
check("customer cannot record sales", custSale.status === 403, custSale);
const noPay = await sell(staff, { items: [{ productId: verde.id, qty: 1 }] });
check("paid sale needs a payment method", noPay.status === 400 && noPay.body?.error === "payment_required", noPay);
const empty = await sell(staff, { items: [], paymentMethod: "cash" });
check("empty sale rejected", empty.status === 400, empty);

const walkIn = await sell(staff, { items: [{ productId: verde.id, qty: 2 }], paymentMethod: "cash" });
check("walk-in sale (no card) recorded, no stamps", walkIn.status === 200 && walkIn.body?.sale?.totalCents === 17000 && walkIn.body.stampsAdded === 0 && !walkIn.body.member, walkIn.body);

const saleId = id();
const s1 = await staff("POST", "/staff/sales", {
  saleId, customerPublicId: anaUser.publicId, paymentMethod: "card",
  items: [{ productId: verde.id, qty: 2 }, { productId: mango.id, qty: 1 }, { productId: playera.id, qty: 1 }, { productId: verde.id, qty: 1 }],
});
check("mixed sale: 4 smoothies + 1 shirt → 4 stamps, total right", s1.body?.stampsAdded === 4 && s1.body.member?.card?.balance === 4 && s1.body.sale.totalCents === 3 * 8500 + 9000 + 45000, s1.body);
const s1b = await staff("POST", "/staff/sales", { saleId, customerPublicId: anaUser.publicId, paymentMethod: "card", items: [{ productId: verde.id, qty: 3 }] });
check("retried sale is not recorded twice", s1b.body?.duplicate === true && s1b.body.member?.card?.balance === 4, s1b.body);
const prods1 = await staff("GET", "/staff/products");
check("shirt stock went 5 → 4", prods1.body?.products?.find((p) => p.id === playera.id)?.stock === 4, prods1.body);

const early = await sell(staff, { customerPublicId: anaUser.publicId, rewardProductId: mango.id, items: [] });
check("reward refused with 4 stamps", early.status === 409 && early.body?.error === "not_enough_stamps", early);

const s2 = await sell(staff, { customerPublicId: anaUser.publicId, items: [{ productId: mango.id, qty: 5 }], paymentMethod: "cash" });
check("5 more smoothies → 9 stamps, 1 reward", s2.body?.member?.card?.balance === 9 && s2.body.member.card.rewardsAvailable === 1, s2.body);

const rewardSale = await sell(staff, { customerPublicId: anaUser.publicId, rewardProductId: mango.id, items: [] });
check("free smoothie: total 0, payment 'free', 1 stamp left", rewardSale.body?.sale?.totalCents === 0 && rewardSale.body.sale.paymentMethod === "free" && rewardSale.body.member.card.balance === 1, rewardSale.body);
check("reward line is marked and earns no stamp", rewardSale.body?.sale?.items?.[0]?.isReward === true && rewardSale.body.stampsAdded === 0, rewardSale.body);
const noCustReward = await sell(staff, { rewardProductId: mango.id, items: [] });
check("reward needs a customer", noCustReward.status === 400, noCustReward);
const merchReward = await sell(staff, { customerPublicId: anaUser.publicId, rewardProductId: playera.id, items: [] });
check("reward must be a smoothie", merchReward.status === 400 || merchReward.status === 409, merchReward);

const selfStamp = await sell(staff, { customerPublicId: staffCardReg.body.user.publicId, items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" });
check("staff cannot stamp her own card", selfStamp.status === 403 && selfStamp.body?.error === "cannot_stamp_self", selfStamp);
const selfMerch = await sell(staff, { customerPublicId: staffCardReg.body.user.publicId, items: [{ productId: playera.id, qty: 1 }], paymentMethod: "card" });
check("staff can buy merch on her own card", selfMerch.status === 200, selfMerch);

// ---------- void ----------
const toVoid = await sell(staff, { customerPublicId: anaUser.publicId, items: [{ productId: verde.id, qty: 2 }, { productId: playera.id, qty: 1 }], paymentMethod: "cash" });
check("sale before void → 3 stamps", toVoid.body?.member?.card?.balance === 3, toVoid.body);
const noReason = await staff("POST", `/staff/sales/${toVoid.body.sale.id}/void`, { reason: " " });
check("void needs a reason", noReason.status === 400, noReason);
const voided = await staff("POST", `/staff/sales/${toVoid.body.sale.id}/void`, { reason: "Se cobró dos veces" });
const anaAfterVoid = await staff("GET", `/staff/member/${anaUser.publicId}`);
const prods2 = await staff("GET", "/staff/products");
check("void reverses stamps", voided.body?.sale?.voidedAt && anaAfterVoid.body?.member?.card?.balance === 1, { voided: voided.body, ana: anaAfterVoid.body });
check("void puts the shirt back (stock 3)", prods2.body?.products?.find((p) => p.id === playera.id)?.stock === 2 + 1, prods2.body?.products?.find((p) => p.id === playera.id));
const again = await staff("POST", `/staff/sales/${toVoid.body.sale.id}/void`, { reason: "x" });
check("cannot void twice", again.status === 409, again);
const otherStaff = client();
const other = `otra-recepcion-${run}@slou.test`;
await admin("POST", "/admin/staff", { email: other });
await staffLogin(otherStaff, other);
const foreignVoid = await otherStaff("POST", `/staff/sales/${walkIn.body.sale.id}/void`, { reason: "x" });
check("staff cannot void someone else's sale", foreignVoid.status === 403 && foreignVoid.body?.error === "void_needs_admin", foreignVoid);
const usedVoid = await admin("POST", `/staff/sales/${s2.body.sale.id}/void`, { reason: "prueba" });
check("void blocked when those stamps were already redeemed", usedVoid.status === 409 && usedVoid.body?.error === "stamps_already_used", usedVoid);

// ---------- day close ----------
const day = await staff("GET", "/staff/sales");
const mine = (day.body?.sales ?? []).filter((s) => [walkIn, s1, s2, rewardSale, toVoid, selfMerch].some((x) => x.body?.sale?.id === s.id));
check("today lists the test sales, voided one flagged", mine.length === 6 && mine.some((s) => s.voidedAt), mine.map((s) => [s.totalCents, s.voidedAt]));
check("day close sums cash and card", day.body?.totals?.cashCents >= 17000 + 45000 && day.body.totals.cardCents >= 3 * 8500 + 9000 + 45000 * 2, day.body?.totals);
const otherDay = await staff("GET", "/staff/sales?date=2020-01-01");
check("reception sees only today", otherDay.status === 403, otherDay);

// ---------- admin edits a sale's date and payment ----------
const late = await sell(staff, { items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" });
const lateId = late.body?.sale?.id;
const yIso = new Date(Date.now() - 30 * 3_600_000).toISOString().slice(0, 10); // studio's yesterday (UTC-6)
check("reception cannot edit a sale", (await staff("PATCH", `/admin/sales/${lateId}`, { date: yIso })).status === 403);
check("a sale cannot move to the future", (await admin("PATCH", `/admin/sales/${lateId}`, { date: "2999-01-01" })).body?.error === "date_in_future");
const moved = await admin("PATCH", `/admin/sales/${lateId}`, { date: yIso, time: "09:30", paymentMethod: "card" });
check("admin moves the sale to yesterday 09:30 and fixes the payment", moved.status === 200 && moved.body?.date === yIso && moved.body.sale?.paymentMethod === "card" && moved.body.sale.edited === true
  && new Date(Date.parse(moved.body.sale.createdAt) - 6 * 3_600_000).toISOString().slice(11, 16) === "09:30", moved.body);
const yDay = await admin("GET", `/staff/sales?date=${yIso}`);
const tDay = await admin("GET", "/staff/sales");
check("the sale now shows in yesterday's close, not today's", yDay.body?.sales?.some((x) => x.id === lateId) && !tDay.body?.sales?.some((x) => x.id === lateId));
const saleLog = await admin("GET", `/admin/sales/${lateId}/changes`);
check("both corrections are in the sale's history", saleLog.body?.changes?.length === 2 && saleLog.body.changes.every((x) => x.staffName), saleLog.body);

// ---------- stock admin ----------
const saleStock = (await staff("GET", "/staff/products")).body?.products?.find((p) => p.id === playera.id);
check("point of sale reports low stock at three pieces", saleStock?.stock === 3 && saleStock.stockStatus === "low", saleStock);
const restockPath = `/staff/catalog/${playera.id}/stock`;
const stockEntry = { movementId: id(), qty: 10, kind: "restock" };
const restock = await staff("POST", restockPath, stockEntry);
check("reception restock returns the new balance and status", restock.body?.product?.stock === 13 && restock.body.product.stockStatus === "ok", restock.body);
const stockRetry = await staff("POST", restockPath, stockEntry);
check("retrying a stock movement does not add units again", stockRetry.body?.product?.stock === 13, stockRetry.body);
const adjNoNote = await admin("POST", `/staff/catalog/${playera.id}/stock`, { movementId: id(), qty: -1, kind: "adjust" });
check("stock adjustment needs a note", adjNoNote.status === 400, adjNoNote);
const off = await admin("PATCH", `/staff/catalog/${mango.id}`, { active: false });
const offSale = await sell(staff, { items: [{ productId: mango.id, qty: 1 }], paymentMethod: "cash" });
check("inactive product cannot be sold", off.body?.product?.active === false && offSale.status === 400, offSale);
await admin("PATCH", `/staff/catalog/${mango.id}`, { active: true });

// ---------- catalog managed by reception, with traceability ----------
check("shop item carries its group and cost", playera.group === "Ropa" && playera.costCents === 20000, playera);
const pinzas = await staff("POST", "/staff/catalog", { name: `Pinzas ${run}`, category: "merch", group: "Accesorios", priceCents: 12000, costCents: 5000, initialStock: 8 });
check("reception can add a shop product", pinzas.status === 200 && pinzas.body?.product?.stock === 8 && pinzas.body.product.group === "Accesorios", pinzas.body);
const dupName = await staff("POST", "/staff/catalog", { name: `PINZAS ${run}`, category: "merch", priceCents: 1 });
check("duplicate product name rejected", dupName.status === 409 && dupName.body?.error === "product_exists", dupName);
const custCatalog = await thief("GET", "/staff/catalog");
check("customers cannot see the catalog", custCatalog.status === 401 || custCatalog.status === 403, custCatalog);
const pid = pinzas.body.product.id;
const repriced = await staff("PATCH", `/staff/catalog/${pid}`, { priceCents: 13000 });
check("reception can change a price", repriced.body?.product?.priceCents === 13000, repriced.body);
const pinzaSale = await sell(staff, { items: [{ productId: pid, qty: 3 }], paymentMethod: "cash" });
check("selling pinzas: total at the new price, no stamps", pinzaSale.body?.sale?.totalCents === 39000 && pinzaSale.body.stampsAdded === 0, pinzaSale.body);
await staff("POST", `/staff/catalog/${pid}/stock`, { movementId: id(), qty: -1, kind: "adjust", note: "Una rota" });
const page = await staff("GET", `/staff/catalog/${pid}`);
const moves = page.body?.movements ?? [];
check("product page: stock ledger with running balance (8 → 5 → 4)",
  page.body?.product?.stock === 4 && moves.length === 3 && moves[0].stockAfter === 4 && moves[0].kind === "adjust" && moves[1].kind === "sale" && moves[1].stockAfter === 5 && moves[2].stockAfter === 8,
  moves.map((m) => [m.kind, m.qty, m.stockAfter, m.staffName]));
check("product page: price change attributed", page.body?.changes?.some((ch) => ch.field === "price" && ch.oldValue === "12000" && ch.newValue === "13000" && ch.staffName), page.body?.changes);
check("product page: units sold and days of stock", page.body?.stats?.units30 === 3 && page.body.stats.daysOfStock === 40 && page.body.byDay.length === 30, page.body?.stats);
const inv = await staff("GET", "/staff/inventory");
const invRow = inv.body?.items?.find((x) => x.id === pid);
check("inventory lists the item with 30-day sales and status", invRow?.stock === 4 && invRow.sold30 === 3 && invRow.status === "ok" && inv.body.totals.valueAtCostCents >= 4 * 5000, invRow);
const rep = await staff("GET", "/staff/reports?days=7&scope=shop");
const repRow = rep.body?.byProduct?.find((x) => x.id === pid);
check("reports: shop scope has the pinzas with margin from the cost at sale time", repRow?.units === 3 && repRow.revenueCents === 39000 && repRow.marginCents === 3 * (13000 - 5000), repRow);
check("reports: shop scope excludes smoothies", !rep.body?.byProduct?.some((x) => x.category === "smoothie") && rep.body.byGroup.some((g) => g.group === "Accesorios"), rep.body?.byGroup);
check("reports are for staff, not customers", (await thief("GET", "/staff/reports")).status >= 401);

// ---------- customer card ----------
const me = await ana("GET", "/me");
check("card shows visits and lifetime smoothies", me.body?.history?.totalSmoothies === 4 + 5 + 1 && me.body.history.visits.length === 3, me.body?.history);

// ---------- dashboard ----------
const dash = await admin("GET", "/admin/dashboard?days=7");
check("dashboard answers with every block", dash.status === 200 && dash.body?.byDay?.length === 7 && Array.isArray(dash.body.byProduct) && dash.body.signupsByWeek?.length >= 12, dash.body && Object.keys(dash.body));
check("dashboard counts smoothies sold (rewards apart)", dash.body?.kpis?.smoothies >= 2 + 4 + 5 && dash.body.kpis.rewardsRedeemed >= 1, dash.body?.kpis);
check("staff cannot open the dashboard", (await staff("GET", "/admin/dashboard")).status === 403);
const list = await admin("GET", `/admin/customers?q=ana-${run}`);
const row = list.body?.customers?.[0];
check("customer table row has profile and activity", list.body?.customers?.length === 1 && row.favorite === mango.name && row.birthday === "03-14" && row.smoothies === 10 && row.lastVisit, row);
const csv = await admin("GET", "/admin/customers.csv");
check("CSV export has header and the customer", typeof csv.body === "string" && csv.body.includes("Nombre,Apellido") && csv.body.includes(`ana-${run}@slou.test`) && /attachment/.test(csv.headers.get("content-disposition") ?? ""), String(csv.body).slice(0, 200));

// ---------- fixing a product's type ----------
const cocoa = await mk({ name: `Cocoa ${run}`, category: "merch", group: "Smoothies", priceCents: 12000, initialStock: 40 });
const fixed = await staff("PATCH", `/staff/catalog/${cocoa.id}`, { category: "smoothie" });
check("an unsold product can switch to smoothie: stamps on, stock off", fixed.status === 200 && fixed.body?.product?.earnsStamp === true && fixed.body.product.trackStock === false && fixed.body.product.category === "smoothie", fixed.body);
const cocoaDetail = await staff("GET", `/staff/catalog/${cocoa.id}`);
check("the type change is in the product history", cocoaDetail.body?.everSold === false && cocoaDetail.body.changes?.some((ch) => ch.field === "category" && ch.oldValue === "merch" && ch.newValue === "smoothie"), cocoaDetail.body?.changes);
check("a missing type is rejected", (await staff("POST", "/staff/catalog", { name: `Sin tipo ${run}`, priceCents: 100 })).body?.error === "invalid_category");
const cocoaSale = await sell(staff, { items: [{ productId: cocoa.id, qty: 1 }], paymentMethod: "cash" });
check("the product sells", cocoaSale.status === 200, cocoaSale.body);
const locked = await staff("PATCH", `/staff/catalog/${cocoa.id}`, { category: "merch" });
check("once sold, reception cannot change the type", locked.status === 403 && locked.body?.error === "kind_locked", locked.body);
check("a sold product still takes other edits", (await staff("PATCH", `/staff/catalog/${cocoa.id}`, { priceCents: 12500 })).body?.product?.priceCents === 12500);

// A smoothie set up as merch by mistake, already sold to a card-holder.
const bea = client();
const beaUser = (await register(bea, { firstName: "Bea", phone: phone(7), email: `bea-${run}@slou.test` })).body?.user;
const wrong = await mk({ name: `Matcha ${run}`, category: "merch", group: "Bebidas", priceCents: 9000, initialStock: 10 });
const beaSale = await sell(staff, { customerPublicId: beaUser?.publicId, items: [{ productId: wrong.id, qty: 2 }], paymentMethod: "cash" });
check("sold as merch: no stamps", beaSale.body?.stampsAdded === 0, beaSale.body);
const wrongDetail = await admin("GET", `/staff/catalog/${wrong.id}`);
check("detail previews the missing stamps", wrongDetail.body?.soldToMembers?.units === 2 && wrongDetail.body.soldToMembers.customers === 1, wrongDetail.body?.soldToMembers);
const relabel = await admin("PATCH", `/staff/catalog/${wrong.id}`, { category: "smoothie", grantStamps: true });
check("admin fixes the type after sales and the missing stamps are given", relabel.status === 200 && relabel.body?.product?.category === "smoothie" && relabel.body.stampsGranted === 2, relabel.body);
const beaMe = await bea("GET", "/me");
check("the customer keeps the sale and gets her stamps", beaMe.body?.card?.balance === 2 && beaMe.body.history?.totalSmoothies === 2, beaMe.body?.card ?? beaMe.body);
const back = await admin("PATCH", `/staff/catalog/${wrong.id}`, { category: "merch" });
check("switching back keeps stamps already given", back.status === 200 && back.body.stampsGranted === 0 && (await bea("GET", "/me")).body?.card?.balance === 2, back.body);
const reflip = await admin("PATCH", `/staff/catalog/${wrong.id}`, { category: "smoothie", grantStamps: true });
check("flipping to smoothie again gives nothing twice", reflip.body?.stampsGranted === 0 && (await bea("GET", "/me")).body?.card?.balance === 2, reflip.body);

// ---------- drinks that earn no stamp (coffee, matcha) ----------
const coffee = await mk({ name: `Café ${run}`, category: "other", priceCents: 4500 });
check("a no-stamp drink: no stamps, no stock, grouped as Bebidas", coffee.earnsStamp === false && coffee.trackStock === false && coffee.group === "Bebidas", coffee);
const coffeeSale = await sell(staff, { customerPublicId: beaUser?.publicId, items: [{ productId: coffee.id, qty: 2 }], paymentMethod: "cash" });
check("selling it to a card-holder adds no stamps", coffeeSale.status === 200 && coffeeSale.body?.stampsAdded === 0 && coffeeSale.body.sale?.totalCents === 9000 && coffeeSale.body.member?.card?.balance === 2, coffeeSale.body);
const drinksRep = await staff("GET", "/staff/reports?days=7&scope=drinks");
const shopRep = await staff("GET", "/staff/reports?days=7&scope=shop");
check("drinks have their own report, apart from the shop", drinksRep.body?.byProduct?.some((p) => p.id === coffee.id) && drinksRep.body.kpis.drinkUnits >= 2 && !shopRep.body?.byProduct?.some((p) => p.id === coffee.id), drinksRep.body?.kpis);
const closeDrinks = (await staff("GET", "/staff/sales")).body?.totals;
check("day close counts drinks apart from shop items", closeDrinks?.drinks >= 2, closeDrinks);
const allRep = await staff("GET", "/staff/reports?days=7");
check("reports: retired smoothies never show as their own category", !allRep.body?.byProduct?.some((p) => p.category === "smoothie") && allRep.body?.kpis?.smoothieUnits === 0 && !allRep.body?.options?.products?.some((p) => /smoothie/i.test(p.category)), allRep.body?.kpis);
const byCoffee = await staff("GET", `/staff/reports?from=${allRep.body?.from}&to=${allRep.body?.to}&product=${coffee.id}`);
check("reports: product filter recalculates totals", byCoffee.body?.byProduct?.length === 1 && byCoffee.body.byProduct[0].id === coffee.id && byCoffee.body.kpis.revenueCents === byCoffee.body.byProduct[0].revenueCents && byCoffee.body.kpis.revenueCents < allRep.body.kpis.revenueCents, byCoffee.body?.kpis);
const cashOnly = await staff("GET", "/staff/reports?days=7&method=cash");
const online = await staff("GET", "/staff/reports?days=7&channel=online");
check("reports: payment and channel filters split the same total", cashOnly.status === 200 && online.status === 200 && cashOnly.body.kpis.revenueCents + online.body.kpis.revenueCents <= allRep.body.kpis.revenueCents && (cashOnly.body.byMethod ?? []).every((m) => m.method === "cash"), { cash: cashOnly.body?.kpis, online: online.body?.kpis });


// ---------- customer administration ----------
const counter = { firstName: "Sofía", lastName: "Ruiz", phone: phone(5), email: `sofia-${run}@slou.test`, marketingOptIn: true };
const created = await staff("POST", "/staff/customers", counter);
const sofiaId = created.body?.customer?.id;
check("reception registers a customer at the counter", created.status === 200 && sofiaId, created);
const staffList = await staff("GET", `/staff/customers?q=sofia-${run}`);
check("reception sees her in the list with full phone, no marketing profile", staffList.body?.customers?.[0]?.phone === phone(5) && !("birthday" in staffList.body.customers[0]), staffList.body);
check("counter sign-up cannot reuse a phone", (await staff("POST", "/staff/customers", { ...counter, email: `otra-${run}@slou.test` })).body?.error === "phone_taken");
const edited = await staff("PATCH", `/staff/customers/${sofiaId}`, { ...counter, email: `sofia.r-${run}@slou.test` });
check("reception edits a customer; only changed fields count", edited.status === 200 && edited.body?.changed === 1, edited);
check("edit cannot take another customer's phone", (await staff("PATCH", `/staff/customers/${sofiaId}`, { ...counter, phone: phone(1) })).body?.error === "phone_taken");
const changes = await staff("GET", `/staff/customers/${sofiaId}/changes`);
check("every change is traced with who and what", changes.body?.changes?.length === 2 && changes.body.changes[0].action === "update" && changes.body.changes[0].changes?.email?.[1] === `sofia.r-${run}@slou.test`, changes.body);
check("reception cannot delete customers", (await staff("DELETE", `/admin/customers/${sofiaId}`)).status === 403);
check("reception cannot import", (await staff("POST", "/admin/customers/import", { rows: [counter] })).status === 403);
check("a customer cannot register others", (await ana("POST", "/staff/customers", counter)).status === 403);

const csvRows = [
  { line: 2, firstName: "Lucía", lastName: "Mora", phone: `+52 ${phone(6)}`, email: `lucia-${run}@slou.test` },
  { line: 3, firstName: "Ana", lastName: "Copia", phone: phone(1), email: `copia-${run}@slou.test` },
  { line: 4, firstName: "Mal", lastName: "Número", phone: "123", email: `mal-${run}@slou.test` },
  { line: 5, firstName: "Lucía", lastName: "Otra vez", phone: phone(6), email: `lucia2-${run}@slou.test` },
];
const preview = await admin("POST", "/admin/customers/import", { rows: csvRows, commit: false });
check("import preview sorts rows into new, duplicate and invalid", preview.body?.summary?.ok === 1 && preview.body.summary.duplicate === 2 && preview.body.summary.invalid === 1 && preview.body.imported === 0, preview.body);
check("preview writes nothing", (await admin("GET", `/admin/customers?q=lucia-${run}`)).body?.customers?.length === 0);
const commit = await admin("POST", "/admin/customers/import", { rows: csvRows, commit: true });
check("import commit inserts only the new one", commit.body?.imported === 1, commit.body);
const reimport = await admin("POST", "/admin/customers/import", { rows: csvRows, commit: true });
check("importing the same file twice adds nobody", reimport.body?.imported === 0 && reimport.body.summary.duplicate === 3, reimport.body);
const lucia = (await admin("GET", `/admin/customers?q=lucia-${run}`)).body?.customers?.[0];
check("imported customer starts at 0 stamps", lucia?.phone === phone(6) && lucia.balance === 0, lucia);

const sofiaPublic = (await staff("GET", `/staff/search?q=sofia.r-${run}`)).body?.members?.[0]?.publicId;
const removed = await admin("DELETE", `/admin/customers/${sofiaId}`);
check("admin deletes a customer: gone from list and QR dead", removed.status === 200 && (await staff("GET", `/staff/customers?q=sofia`)).body?.customers?.every((x) => x.id !== sofiaId) && (await staff("GET", `/staff/member/${sofiaPublic}`)).status === 404);
check("a deleted customer's phone can register again", (await staff("POST", "/staff/customers", counter)).status === 200);

// ---------- finance ----------
// A random far-past month per run keeps the totals isolated from earlier runs.
const fm = `${1200 + Math.floor(Math.random() * 700)}-0${1 + Math.floor(Math.random() * 9)}`;
const mondayIn = (() => { for (let d = 1; d <= 7; d++) { const iso = `${fm}-0${d}`; if (new Date(`${iso}T00:00:00Z`).getUTCDay() === 1) return d; } })();
const dayIn = (d) => `${fm}-${String(d).padStart(2, "0")}`;
const mkTeacher = async (name, scheme, rateCents) => (await admin("POST", "/admin/finance/teachers", { name: `${name} ${run}`, scheme, rateCents })).body?.id;
const meli = await mkTeacher("Meli", "per_class_tiered");
const sof = await mkTeacher("Sof", "per_class_flat", 20000);
const jess = await mkTeacher("Jess", "weekly_fixed", 355000);
check("teachers are created with their pay scheme", meli && sof && jess);
check("teacher birthday is MM-DD", (await admin("PATCH", `/admin/finance/teachers/${sof}`, { birthday: "13-40" })).body?.error === "invalid_birthday");
const homeDay = (await admin("GET", "/staff/home")).body?.today;
await admin("PATCH", `/admin/finance/teachers/${sof}`, { birthday: homeDay.slice(5) });
check("home lists today's birthdays, teachers included", ((await admin("GET", "/staff/home")).body?.birthdays ?? []).some((b) => b.name === `Sof ${run}` && b.who === "teacher" && b.inDays === 0));
const nav_put = await admin("PUT", "/staff/me/nav-order", { order: ["Finanzas", "Inicio", "Ventas"] });
const nav_bad = await admin("PUT", "/staff/me/nav-order", { order: ["Finanzas", "Finanzas"] });
const nav_get = await admin("GET", "/staff/me/nav-order");
check("side menu order saves per account and refuses bad names", nav_put.status === 200 && nav_bad.status === 400 && (await admin("PUT", "/staff/me/nav-order", { order: ["Hackeo"] })).status === 400 && nav_get.body?.order?.join() === "Finanzas,Inicio,Ventas", nav_get.body);
await admin("PUT", "/staff/me/nav-order", { order: [] });
check("teacher names are unique", (await admin("POST", "/admin/finance/teachers", { name: `meli ${run}`, scheme: "per_class_tiered" })).status === 409);
check("finance is admin-only", (await staff("GET", "/admin/finance/summary")).status === 403);
const teach = (teacherId, date, people) => admin("POST", "/admin/finance/classes", { teacherId, date, time: "08:00", people });
const k0 = await teach(meli, dayIn(10), 0), k2 = await teach(meli, dayIn(11), 2), k5 = await teach(meli, dayIn(12), 5);
check("attendance rule: nobody came → $100, any attendance → $200", k0.body?.payCents === 10000 && k2.body?.payCents === 20000 && k5.body?.payCents === 20000, [k0.body, k2.body, k5.body]);
const kc = await admin("POST", "/admin/finance/classes", { teacherId: meli, date: dayIn(13), cancelled: true });
const kcFlat = await admin("POST", "/admin/finance/classes", { teacherId: sof, date: dayIn(13), cancelled: true });
check("a class cancelled ahead pays $0 under any scheme, no head count needed", kc.body?.payCents === 0 && kcFlat.body?.payCents === 0, [kc.body, kcFlat.body]);
check("tiered class needs the head count", (await admin("POST", "/admin/finance/classes", { teacherId: meli, date: dayIn(12) })).body?.error === "people_required");
const kpm = await admin("POST", "/admin/finance/classes", { teacherId: meli, date: dayIn(9), time: "7:00 pm", people: 3 });
const kpmRow = (await admin("GET", `/admin/finance/classes?month=${dayIn(9).slice(0, 7)}`)).body?.classes?.find((x) => x.id === kpm.body?.id);
check("a class hour typed as '7:00 pm' is stored as 19:00", kpmRow?.time === "19:00", kpmRow ?? kpm.body);
await admin("POST", `/admin/finance/classes/${kpm.body?.id}/void`);
check("a class hour that is not an hour is rejected", (await admin("POST", "/admin/finance/classes", { teacherId: meli, date: dayIn(9), time: "a las 7", people: 3 })).body?.error === "invalid_time");
check("flat rate ignores attendance", (await teach(sof, dayIn(10), 6)).body?.payCents === 20000);
const j1 = await teach(jess, dayIn(mondayIn), null), j2 = await teach(jess, dayIn(mondayIn + 2), null);
check("weekly pay lands once per week", j1.body?.payCents === 355000 && j2.body?.payCents === 0, [j1.body, j2.body]);
await admin("POST", `/admin/finance/classes/${j1.body.id}/void`);
const jessClasses = (await admin("GET", `/admin/finance/classes?month=${fm}&teacherId=${jess}`)).body?.classes ?? [];
check("voiding the paid class moves the week to her other class", jessClasses.find((x) => x.id === j2.body.id)?.payCents === 355000, jessClasses);
const pay = await admin("POST", "/admin/finance/payments", { teacherId: meli, date: dayIn(15), amountCents: 30000, method: "transfer", paidFrom: "SLOU" });
check("payment recorded", pay.status === 200, pay.body);
const roster = (await admin("GET", `/admin/finance/teachers?month=${fm}`)).body;
const meliRow = roster?.teachers?.find((x) => x.id === meli);
check("teacher balance: earned − paid", meliRow?.earnedCents === 50000 && meliRow.paidCents === 30000 && meliRow.owedCents === 20000 && meliRow.people === 7 && meliRow.classes === 3, meliRow);
// ---------- "Pagar maestras" (payroll) ----------
check("reception cannot open payroll", (await staff("GET", "/admin/finance/payroll")).status === 403);
const roll = (await admin("GET", "/admin/finance/payroll")).body;
const meliRoll = roll?.teachers?.find((x) => x.id === meli);
check("payroll is a Mon–Sun board with every active teacher", roll?.week?.days?.length === 7 && new Date(`${roll.week.start}T12:00:00Z`).getUTCDay() === 1 && meliRoll?.days?.length === 7 && roll.teachers.some((x) => x.id === sof), roll?.week);
check("payroll: this week has nothing of hers, the old month shows as owed from before", meliRoll?.weekCents === 0 && meliRoll.pendingCents === 0 && meliRoll.earlierCents === 20000 && meliRoll.lastMethod === "transfer" && meliRoll.lastPaidFrom === "SLOU", meliRoll);
const oldWeek = (await admin("GET", `/admin/finance/payroll?week=${dayIn(12)}`)).body?.teachers?.find((x) => x.id === meli);
check("a past week: payments cover the oldest classes first, so her last class is what is left", oldWeek?.pendingCents === 20000 && oldWeek.paidCents === oldWeek.weekCents - 20000 && oldWeek.days.reduce((n, x) => n + x.cents, 0) === oldWeek.weekCents, oldWeek);
const quick = await admin("POST", "/admin/finance/payments/batch", { payments: [{ teacherId: meli, amountCents: 20000, method: "cash", paidFrom: "SLOU" }] });
const afterQuick = (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === meli);
const oldWeekPaid = (await admin("GET", `/admin/finance/payroll?week=${dayIn(12)}`)).body?.teachers?.find((x) => x.id === meli);
check("one-tap payment settles her and remembers the method", quick.body?.ids?.length === 1 && afterQuick?.earlierCents === 0 && afterQuick.lastMethod === "cash" && oldWeekPaid?.pendingCents === 0, [afterQuick, oldWeekPaid]);
check("the payment is tagged with its week", (await admin("GET", "/admin/finance/payroll")).body?.recent?.find((x) => x.id === quick.body.ids[0])?.weekStart === roll.week.start);
await admin("POST", "/admin/finance/payments/void-batch", { ids: quick.body.ids });
check("'Deshacer' brings the balance back", (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === meli)?.earlierCents === 20000);
check("a batch with a bad row records nothing", (await admin("POST", "/admin/finance/payments/batch", { payments: [{ teacherId: meli, amountCents: 100, method: "cash", paidFrom: "SLOU" }, { teacherId: "nope", amountCents: 100, method: "cash", paidFrom: "SLOU" }] })).status === 404
  && (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === meli)?.earlierCents === 20000);
check("at most 6 people per class (6 beds)", (await teach(meli, dayIn(14), 7)).body?.error === "invalid_people");
check("tier table needs a 0 row", (await admin("PUT", "/admin/finance/tiers", { tiers: [{ minPeople: 1, rateCents: 100 }] })).body?.error === "tiers_need_zero");

const inc = await admin("POST", "/admin/finance/income", { sourceId: "src-fitpass", period: fm, amountCents: 144000, visits: 18 });
const bad = await admin("POST", "/admin/finance/income", { sourceId: "src-koltin", period: fm, amountCents: 999900 });
await admin("POST", `/admin/finance/income/${bad.body.id}/void`);
await admin("POST", "/admin/finance/income", { sourceId: "src-private", period: fm, amountCents: 160000 });
await admin("POST", "/admin/finance/expenses", { recurringId: "rec-renta", period: fm, spentOn: dayIn(1), amountCents: 3800000, paidFrom: "SLOU" });
await admin("POST", "/admin/finance/expenses", { category: "Insumos smoothies", concept: "Fresa", period: fm, spentOn: dayIn(4), amountCents: 24326, paidFrom: `Montse ${run}` });
check("an expense needs a concept", (await admin("POST", "/admin/finance/expenses", { category: "Otros", period: fm, amountCents: 100, paidFrom: "SLOU" })).body?.error === "invalid_concept");
const exp = (await admin("GET", `/admin/finance/expenses?month=${fm}`)).body;
check("fixed expenses show as a paid checklist", inc.status === 200 && exp?.recurring?.find((r) => r.id === "rec-renta")?.paidCents === 3800000 && exp.recurring.find((r) => r.id === "rec-luz")?.paidCents === 0, exp?.recurring);
check("who paid out of pocket becomes a suggestion", exp?.accounts?.[0] === "SLOU" && exp.accounts.includes(`Montse ${run}`), exp?.accounts);

const sum = (await admin("GET", `/admin/finance/summary?month=${fm}`)).body;
check("statement: income by source, voided rows left out", sum?.income?.platforms === 144000 && sum.income.other === 160000 && sum.income.counter === 0, sum?.income);
check("statement: teachers by payments, fixed and variable apart", sum?.expenses?.teachers === 30000 && sum.expenses.fixed === 3800000 && sum.expenses.variable === 24326, sum?.expenses);
check("statement: result and trend agree", sum?.result === 144000 + 160000 - (30000 + 3800000 + 24326) && sum.trend.at(-1).result === sum.result && sum.trend.length === 12, { result: sum?.result, last: sum?.trend?.at(-1) });
check("sheet: the spreadsheet view keeps the statement's totals, gross over net",
  sum?.sheet && sum.sheet.balanceNet === sum.result && sum.sheet.incomeNet === sum.income.total && sum.sheet.payrollCents === sum.expenses.teachers
  && sum.sheet.fixedCents + sum.sheet.generalCents + sum.sheet.payrollCents === sum.sheet.expensesCents && sum.sheet.incomeGross >= sum.sheet.incomeNet
  && sum.sheet.payroll.reduce((n, w) => n + w.cents, 0) === sum.sheet.payrollCents
  && Array.isArray(sum.sheet.bookings) && sum.sheet.platforms.every((p) => p.basis !== "none" || p.netCents === 0), sum?.sheet);
const finExp = (await admin("GET", `/admin/finance/expenses?month=${fm}`)).body;
const finInc = (await admin("GET", `/admin/finance/income?month=${fm}`)).body;
check("Gastos: fixed costs paid against expected, and its balance is Resumen's result", finExp?.totals?.result === sum.result && finInc?.totals?.result === sum.result
  && finExp.recurring.find((r) => r.id === "rec-renta")?.settledCents === 3800000 && finExp.fixed.settledCents >= 3800000 && finExp.totals.expenses.teachers === sum.expenses.teachers, { totals: finExp?.totals, fixed: finExp?.fixed });
check("statement: money out by account", sum?.paidFrom?.find((a) => a.account === `Montse ${run}`)?.cents === 24326, sum?.paidFrom);

// ---------- automatic fixed costs (same amount every month) ----------
const curMonth = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 7);
const soft = await admin("POST", "/admin/finance/recurring", { name: `Software ${run}`, expectedCents: 25000, auto: true });
check("an automatic fixed cost needs an amount", (await admin("POST", "/admin/finance/recurring", { name: `Sin monto ${run}`, auto: true })).body?.error === "auto_needs_amount");
const autoExp = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body;
const softRows = () => autoExp.entries.filter((e) => e.recurringId === soft.body.id);
check("Fitune books itself at 1,300 and is not pending", autoExp?.recurring?.find((r) => r.id === "rec-fitune")?.paidCents >= 130000 && autoExp.entries.some((e) => e.recurringId === "rec-fitune" && e.note === "Automático" && e.amountCents === 130000), autoExp?.recurring);
check("electricity stays a manual monthly entry", autoExp?.recurring?.find((r) => r.id === "rec-luz")?.autoFrom === null);
check("a new automatic cost is booked for this month", softRows().length === 1 && softRows()[0].amountCents === 25000 && softRows()[0].paidFrom === "SLOU", softRows());
await admin("POST", `/admin/finance/expenses/${softRows()[0].id}/void`);
const autoAgain = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body;
check("a voided automatic month is not booked again", autoAgain.entries.filter((e) => e.recurringId === soft.body.id).length === 1 && autoAgain.recurring.find((r) => r.id === soft.body.id)?.paidCents === 0);
const autoOff = await admin("PATCH", `/admin/finance/recurring/${soft.body.id}`, { auto: false });
check("automatic can be switched off", autoOff.status === 200 && (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.recurring?.find((r) => r.id === soft.body.id)?.autoFrom === null);

const luzIn = async (m) => (await admin("GET", `/admin/finance/expenses?month=${m}`)).body?.recurring?.find((r) => r.id === "rec-luz");
const [luzNov, luzDec, luzOct] = [await luzIn("2026-11"), await luzIn("2026-12"), await luzIn("2026-10")];
check("electricity is bimonthly: due Oct and Dec, not Nov", luzNov?.everyMonths === 2 && !luzNov.due && luzDec?.due === 1 && luzOct?.due === 1, { luzNov, luzDec });
const bim = await admin("PATCH", `/admin/finance/recurring/${soft.body.id}`, { everyMonths: 2 });
const softNow = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.recurring?.find((r) => r.id === soft.body.id);
check("switching to bimonthly anchors on the last paid month", bim.status === 200 && softNow?.everyMonths === 2 && softNow.cycleFrom === curMonth, softNow);

const rentNov = (await admin("GET", "/admin/finance/expenses?month=2026-11")).body?.recurring?.find((r) => r.id === "rec-renta");
check("rent: 22,480.80 fixed from November, due on the 10th", rentNov?.expectedCents === 2248080 && rentNov.autoFrom === "2026-11" && rentNov.dueDay === 10, rentNov);
const lease = await admin("POST", "/admin/finance/recurring", { name: `Local ${run}`, expectedCents: 100000, auto: true });
await admin("PATCH", `/admin/finance/recurring/${lease.body.id}`, { dueDay: 1 });
const leaseRow = async () => (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.recurring?.find((r) => r.id === lease.body.id);
const unpaid = await leaseRow();
check("a booked cost with a deadline waits for 'Ya se pagó'", unpaid?.dueDay === 1 && unpaid.unconfirmedId && !unpaid.paidOn, unpaid);
const homeAlerts = (await admin("GET", "/staff/home")).body?.alerts ?? [];
const leaseAlert = homeAlerts.find((a) => a.text.startsWith(`Local ${run}`));
check("home warns about the unconfirmed deadline, with the action in place", leaseAlert && /venc/.test(leaseAlert.text) && leaseAlert.post === `/admin/finance/expenses/${unpaid.unconfirmedId}/paid`, homeAlerts.map((a) => a.text));
await admin("POST", leaseAlert.post, {});
// Regression: a cost registered by hand without a payment date (like the Excel
// import) is paid. The list and the home alert must agree on that.
const water = await admin("POST", "/admin/finance/recurring", { name: `Agua ${run}`, expectedCents: 30000 });
await admin("PATCH", `/admin/finance/recurring/${water.body.id}`, { dueDay: 1 });
await admin("POST", "/admin/finance/expenses", { recurringId: water.body.id, period: curMonth, amountCents: 30000, paidFrom: "SLOU" });
const waterRow = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.recurring?.find((r) => r.id === water.body.id);
const waterAlert = ((await admin("GET", "/staff/home")).body?.alerts ?? []).find((a) => a.text.startsWith(`Agua ${run}`));
check("a payment registered without a date clears both the list and the home alert", waterRow?.paidCents === 30000 && !waterRow.unconfirmedId && !waterAlert, { waterRow, waterAlert });
const paidLease = await leaseRow();
const homeAfter = (await admin("GET", "/staff/home")).body?.alerts ?? [];
check("after 'Ya se pagó' it shows the date and the alert goes away", paidLease?.paidOn && !paidLease.unconfirmedId && !homeAfter.some((a) => a.text.startsWith(`Local ${run}`)), paidLease);

// ---------- expense catalogs: categories and accounts live in D1 ----------
const cat0 = (await admin("GET", "/admin/finance/catalogs")).body;
check("catalogs: seeded categories, SLOU first among accounts", cat0?.categories?.some((k) => k.name === "Gastos fijos") && cat0.categories.some((k) => k.name === "Limpieza") && cat0.accounts?.[0]?.name === "SLOU", cat0);
check("catalogs: names typed before (expenses) are in the catalog", cat0?.categories?.some((k) => k.name === "Insumos smoothies") && cat0.accounts.some((a) => a.name === `Montse ${run}`));
const newCat = await admin("POST", "/admin/finance/categories", { name: `Obra ${run}` });
const sameCat = await admin("POST", "/admin/finance/categories", { name: `  obra   ${run.toUpperCase()} ` });
check("catalogs: a new category is created once; another spelling returns it", newCat.body?.created === true && sameCat.body?.created === false && sameCat.body.id === newCat.body.id && sameCat.body.name === `Obra ${run}`, [newCat.body, sameCat.body]);
const newAcc = await admin("POST", "/admin/finance/accounts", { name: `Cuenta personal ${run}` });
check("catalogs: a new account is created", newAcc.status === 200 && newAcc.body?.created === true && newAcc.body.id, newAcc.body);
check("catalogs: a blank name is rejected", (await admin("POST", "/admin/finance/categories", { name: "   " })).body?.error === "invalid_name");
check("expenses: unknown category or account ids are rejected",
  (await admin("POST", "/admin/finance/expenses", { categoryId: "nope", concept: "x", period: curMonth, amountCents: 100, paidFrom: "SLOU" })).body?.error === "invalid_category"
  && (await admin("POST", "/admin/finance/expenses", { category: "Otros", concept: "x", period: curMonth, amountCents: 100, accountId: "nope" })).body?.error === "invalid_paid_from");
await admin("POST", "/admin/finance/expenses", { category: `Fantasma ${run}`, period: curMonth, amountCents: 100, paidFrom: `Fantasma ${run}` });
const catGhost = (await admin("GET", "/admin/finance/catalogs")).body;
check("expenses: a rejected expense adds nothing to the catalogs", !catGhost.categories.some((k) => k.name === `Fantasma ${run}`) && !catGhost.accounts.some((a) => a.name === `Fantasma ${run}`));
const once = await admin("POST", "/admin/finance/expenses", { categoryId: newCat.body.id, concept: "Pintura", period: curMonth, spentOn: `${curMonth}-01`, amountCents: 50000, accountId: newAcc.body.id });
const once2 = await admin("POST", "/admin/finance/expenses", { category: `OBRA ${run}`, concept: "Brochas", period: curMonth, amountCents: 12000, paidFrom: `cuenta PERSONAL ${run}` });
const onceRows = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.entries?.filter((e) => [once.body?.id, once2.body?.id].includes(e.id)) ?? [];
check("one-off expense by id or by any spelling: stored with the catalog's name and ids", onceRows.length === 2 && onceRows.every((e) => e.kind === "variable" && e.category === `Obra ${run}` && e.categoryId === newCat.body.id && e.paidFrom === `Cuenta personal ${run}` && e.accountId === newAcc.body.id), onceRows);
const gym = await admin("POST", "/admin/finance/expenses", { recurring: { name: `Gimnasio ${run}` }, category: `Obra ${run}`, period: curMonth, amountCents: 70000, paidFrom: "SLOU" });
const gymExp = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body;
const gymRec = gymExp?.recurring?.find((r) => r.id === gym.body?.recurringId);
const gymRow = gymExp?.entries?.find((e) => e.id === gym.body?.id);
check("new fixed cost and its first payment in one step, under its category", gymRec?.name === `Gimnasio ${run}` && gymRec.paidCents === 70000 && gymRec.expectedCents === 70000 && gymRec.autoFrom === null && gymRec.categoryId === newCat.body.id
  && gymRow?.kind === "fixed" && gymRow.recurringId === gymRec.id && gymRow.concept === `Gimnasio ${run}` && gymRow.categoryId === newCat.body.id && gymRow.accountId === "acc-slou", { gymRec, gymRow });
check("a fixed cost with an existing name is refused", (await admin("POST", "/admin/finance/expenses", { recurring: { name: `gimnasio ${run}` }, period: curMonth, amountCents: 100, paidFrom: "SLOU" })).body?.error === "recurring_exists");
const host = await admin("POST", "/admin/finance/expenses", { recurring: { name: `Hosting ${run}`, auto: true }, period: curMonth, amountCents: 9900, paidFrom: "SLOU" });
const hostExp = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body;
const hostRows = hostExp?.entries?.filter((e) => e.recurringId === host.body?.recurringId) ?? [];
check("a new automatic fixed cost is paid once this month (not booked twice), as \"Gastos fijos\"", hostExp?.recurring?.find((r) => r.id === host.body?.recurringId)?.autoFrom === curMonth && hostRows.length === 1 && hostRows[0].category === "Gastos fijos" && hostRows[0].categoryId === "cat-fijos", hostRows);
await admin("PATCH", `/admin/finance/recurring/${host.body?.recurringId}`, { category: `obra ${run}` });
check("a fixed cost's category can be changed by name", (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.recurring?.find((r) => r.id === host.body?.recurringId)?.categoryId === newCat.body.id);
const books = await admin("POST", "/admin/finance/recurring", { name: `Contador ${run}`, expectedCents: 80000, auto: true, categoryId: newCat.body.id });
const booked = (await admin("GET", `/admin/finance/expenses?month=${curMonth}`)).body?.entries?.find((e) => e.recurringId === books.body?.id);
check("automatic months are booked under the fixed cost's category", booked?.category === `Obra ${run}` && booked.categoryId === newCat.body.id && booked.note === "Automático", booked);
const byCat = (await admin("GET", `/admin/finance/expenses?month=${curMonth}&categoryId=${newCat.body.id}`)).body?.entries ?? [];
const byAcc = (await admin("GET", `/admin/finance/expenses?month=${curMonth}&accountId=${newAcc.body.id}`)).body?.entries ?? [];
const byBoth = (await admin("GET", `/admin/finance/expenses?month=${curMonth}&categoryId=${newCat.body.id}&accountId=acc-slou`)).body?.entries ?? [];
check("filter by category: one-off and fixed alike", byCat.length === 4 && byCat.every((e) => e.categoryId === newCat.body.id) && byCat.some((e) => e.kind === "fixed"), byCat.map((e) => e.concept));
check("filter by account", byAcc.length === 2 && byAcc.every((e) => e.accountId === newAcc.body.id), byAcc.map((e) => e.concept));
check("filter by category and account together", byBoth.length === 2 && byBoth.every((e) => e.kind === "fixed"), byBoth.map((e) => e.concept));
const cat1 = (await admin("GET", "/admin/finance/catalogs")).body;
check("catalogs: spending per category and per account", cat1?.categories?.find((k) => k.id === newCat.body.id)?.cents === 50000 + 12000 + 70000 + 80000 && cat1.accounts.find((a) => a.id === newAcc.body.id)?.uses === 2, [cat1?.categories?.find((k) => k.id === newCat.body.id), cat1?.accounts?.find((a) => a.id === newAcc.body.id)]);
const payAcc = await admin("POST", "/admin/finance/payments", { teacherId: meli, date: dayIn(15), amountCents: 100, method: "cash", paidFrom: `CUENTA personal ${run}` });
const payRow = (await admin("GET", `/admin/finance/payments?month=${fm}`)).body?.payments?.find((p) => p.id === payAcc.body?.id);
await admin("POST", `/admin/finance/payments/${payAcc.body?.id}/void`);
check("payroll uses the same accounts: any spelling is stored as the catalog's", payRow?.paidFrom === `Cuenta personal ${run}`, payRow);

// ---------- timetable & reception's day ----------
const todayIso = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10); // studio local day (UTC-6)
const weekday = ((new Date(`${todayIso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const slotTime = "00:00"; // The earliest slot is past except during the first minute of the day.
check("reception cannot edit the timetable", (await staff("POST", "/admin/finance/schedule", { teacherId: meli, weekdays: [weekday], time: slotTime })).status === 403);
const displayHoursPath = "/admin/finance/schedule/display-hours";
check("optional schedule rows are off by default", (await admin("GET", "/admin/finance/schedule")).body?.displayHours?.length === 0);
check("reception cannot change the studio's visible hours", (await staff("PUT", displayHoursPath, { hours: ["12:30"] })).status === 403);
await admin("PUT", displayHoursPath, { hours: ["21:00", "16:30", "12:00", "06:00", "16:30"] });
check("the timetable returns the studio's selected optional rows", (await admin("GET", "/admin/finance/schedule")).body?.displayHours?.join(",") === "06:00,12:00,16:30,21:00");
check("visible optional hours reject early times", (await admin("PUT", displayHoursPath, { hours: ["05:00"] })).body?.error === "invalid_time");
check("visible optional hours reject late times", (await admin("PUT", displayHoursPath, { hours: ["22:00"] })).body?.error === "invalid_time");
check("rejecting a time preserves the selected rows", (await admin("GET", "/admin/finance/schedule")).body?.displayHours?.join(",") === "06:00,12:00,16:30,21:00");
check("clearing the hours restores the defaults", (await admin("PUT", displayHoursPath, { hours: [] })).body?.displayHours?.length === 0);
const sch = await admin("POST", "/admin/finance/schedule", { teacherId: meli, weekdays: [weekday, weekday === 7 ? 1 : weekday + 1], time: slotTime });
check("timetable slot added for two days at once", sch.status === 200, sch.body);
const dayView = await staff("GET", "/staff/classes/day");
const slot = dayView.body?.slots?.find((x) => x.teacherId === meli && x.time === slotTime);
check("reception sees today's slot, unrecorded", slot && slot.classId === null, dayView.body?.slots?.slice(0, 3));
const homeBefore = await staff("GET", "/staff/home");
const slotIsPast = slotTime < new Date(Date.now() - 6 * 3_600_000).toISOString().slice(11, 16);
check("home flags past slots for reception, with no finance block", (homeBefore.body?.classes?.overdue >= 1) === slotIsPast && homeBefore.body.finance === null && homeBefore.body.alerts.some((a) => a.href === "/staff/clases") === slotIsPast, homeBefore.body);
const todayCell = (r) => r?.days?.find((x) => x.date === todayIso);
const rollBefore = (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === meli);
check("payroll board: today's slot counts as still to give, nothing earned yet", todayCell(rollBefore)?.upcoming >= 1 && todayCell(rollBefore).cents === 0 && rollBefore.earlierCents === 20000, rollBefore);
const rec1 = await staff("POST", "/staff/classes", { scheduleId: slot.slotId, teacherId: meli, date: todayIso, people: 3 });
const rollAfter = (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === meli);
check("payroll board: once recorded, today adds to the week, apart from earlier weeks", todayCell(rollAfter)?.cents === 20000 && todayCell(rollAfter).people === 3 && todayCell(rollAfter).upcoming === todayCell(rollBefore).upcoming - 1
  && rollAfter.weekCents === 20000 && rollAfter.pendingCents === 20000 && rollAfter.earlierCents === 20000, rollAfter);
check("payroll board: each class shows its people and what it pays, plus the ones still to give", todayCell(rollAfter)?.items?.some((k) => k.recorded && k.time === slotTime && k.people === 3 && k.payCents === 20000)
  && rollBefore.days.find((x) => x.date === todayIso)?.items?.some((k) => !k.recorded && k.time === slotTime), todayCell(rollAfter)?.items);
check("reception records a class without seeing its pay", rec1.status === 200 && rec1.body?.id && !("payCents" in rec1.body), rec1.body);
check("the same slot cannot be recorded twice", (await staff("POST", "/staff/classes", { scheduleId: slot.slotId, teacherId: meli, date: todayIso, people: 3 })).body?.error === "class_already_recorded");
const after = (await staff("GET", "/staff/classes/day")).body?.slots?.find((x) => x.slotId === slot.slotId);
check("the slot shows as recorded with its head count", after?.classId === rec1.body.id && after.people === 3, after);
check("reception can undo its own class", (await staff("POST", `/staff/classes/${rec1.body.id}/void`)).status === 200 && (await staff("POST", `/staff/classes/${rec1.body.id}/restore`)).status === 200);
const adminHome = await admin("GET", "/staff/home");
check("admin home carries the month and pending alerts", adminHome.body?.finance && typeof adminHome.body.finance.result === "number" && Array.isArray(adminHome.body.alerts), adminHome.body?.finance);
const ins = adminHome.body?.insights;
check("admin home carries its charts: two weeks of visits, occupancy by hour, income and expense mix, sentences", ins && ins.week?.length === 14 && ins.beds === 6
  && Array.isArray(ins.occupancy) && ins.occupancy.every((o) => /^\d\d:00$/.test(o.label) && o.avg <= 6) && Array.isArray(ins.incomeMix) && Array.isArray(ins.expenseMix)
  && Array.isArray(ins.highlights) && typeof ins.winBack?.count === "number", ins);
check("reception's home has no charts (they carry money)", homeBefore.body?.insights === null, homeBefore.body?.insights);
const tomorrowIso = new Date(Date.parse(`${todayIso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
check("a class cannot be recorded ahead of its day", (await staff("POST", "/staff/classes", { teacherId: meli, date: tomorrowIso, time: "09:00", people: 2 })).body?.error === "future_class");
const tmSlot = (await staff("GET", `/staff/classes/day?date=${tomorrowIso}`)).body?.slots?.find((x) => x.slotId && x.regularTeacherId === meli && x.time === slotTime);
const swap = await staff("PUT", "/staff/classes/day/teachers", { date: tomorrowIso, changes: [{ scheduleId: tmSlot?.slotId, teacherId: sof }] });
const tmAfter = (await staff("GET", `/staff/classes/day?date=${tomorrowIso}`)).body?.slots?.find((x) => x.slotId === tmSlot?.slotId);
check("'Guardar' keeps the teacher change for that day", swap.status === 200 && tmAfter?.teacherId === sof && tmAfter.regularTeacherId === meli, [swap.body, tmAfter]);
const sofWeek = (await admin("GET", `/admin/finance/payroll?week=${tomorrowIso}`)).body?.teachers?.find((x) => x.id === sof);
check("the substitute's board counts that class as hers", sofWeek?.days?.find((x) => x.date === tomorrowIso)?.upcoming >= 1, sofWeek?.days);
check("the change is only for that day", (await staff("GET", `/staff/classes/day?date=${new Date(Date.parse(`${todayIso}T12:00:00Z`) + 8 * 86_400_000).toISOString().slice(0, 10)}`)).body?.slots?.find((x) => x.slotId === tmSlot?.slotId)?.teacherId === meli);
await staff("PUT", "/staff/classes/day/teachers", { date: tomorrowIso, changes: [{ scheduleId: tmSlot?.slotId, teacherId: meli }] });
check("choosing her regular teacher again undoes the change", (await staff("GET", `/staff/classes/day?date=${tomorrowIso}`)).body?.slots?.find((x) => x.slotId === tmSlot?.slotId)?.teacherId === meli);
check("a teacher change to an unknown teacher saves nothing", (await staff("PUT", "/staff/classes/day/teachers", { date: tomorrowIso, changes: [{ scheduleId: tmSlot?.slotId, teacherId: "nope" }] })).status >= 400);
const ex = await staff("POST", "/staff/classes/extra", { date: todayIso, time: "21:15", teacherId: sof });
const exSlot = (await staff("GET", "/staff/classes/day")).body?.slots?.find((x) => x.planId === ex.body?.id);
check("an extra class shows in today's grid, still to record", ex.status === 200 && exSlot?.time === "21:15" && exSlot.teacherId === sof && exSlot.classId === null, [ex.body, exSlot]);
check("the extra is only for that day", !(await staff("GET", `/staff/classes/day?date=${tomorrowIso}`)).body?.slots?.some((x) => x.planId === ex.body?.id));
const exRec = await staff("POST", "/staff/classes", { planId: ex.body.id, teacherId: sof, date: todayIso, people: 6 });
check("recording the extra fills its card", exRec.status === 200 && (await staff("GET", "/staff/classes/day")).body?.slots?.find((x) => x.planId === ex.body.id)?.people === 6, exRec.body);
check("a recorded extra cannot be removed", (await staff("POST", `/staff/classes/extra/${ex.body.id}/void`)).status >= 400);
check("the same extra cannot be recorded twice", (await staff("POST", "/staff/classes", { planId: ex.body.id, teacherId: sof, date: todayIso, people: 2 })).status >= 400);
const ex2 = await staff("POST", "/staff/classes/extra", { date: todayIso, time: "21:45", teacherId: sof });
const exFuture = await staff("POST", "/staff/classes/extra", { date: tomorrowIso, time: "10:00", teacherId: sof });
check("an extra can be scheduled before its day, without people", exFuture.status === 200 && (await staff("GET", `/staff/classes/day?date=${tomorrowIso}`)).body?.slots?.some((x) => x.planId === exFuture.body?.id && x.classId === null));
await staff("POST", `/staff/classes/extra/${exFuture.body?.id}/void`);
check("an extra not given yet can be removed", (await staff("POST", `/staff/classes/extra/${ex2.body?.id}/void`)).status === 200 && !(await staff("GET", "/staff/classes/day")).body?.slots?.some((x) => x.planId === ex2.body?.id));
check("class statistics are admin-only", (await staff("GET", "/admin/stats/classes?days=7")).status === 403);
const cst = (await admin("GET", "/admin/stats/classes?days=7")).body;
check("class statistics: by teacher, hour, weekday and the fullest classes", cst?.beds === 6 && cst.summary?.classes >= 2 && cst.byTeacher?.some((x) => x.label === `Sof ${run}` && x.people >= 6) && cst.byHour?.some((x) => x.label === "21:00")
  && cst.byWeekday?.some((x) => x.wd === weekday) && cst.best?.[0]?.people === 6, cst?.summary);
check("class statistics: visits by weekday come from every source", Array.isArray(cst?.visitsByWeekday) && cst.visitsByWeekday.every((x) => x.wd >= 1 && x.wd <= 7 && x.visits > 0));
check("reservation analysis is admin-only", (await staff("GET", "/admin/stats/reservations?days=7")).status === 403);
const rst = (await admin("GET", "/admin/stats/reservations?days=7")).body;
const rsum = rst?.summary;
check("reservation analysis: occupancy and attendance add up across views", rst?.beds === 6 && rsum?.classes >= 1
  && rsum.reservations === rsum.attended + rsum.noShow + rsum.pending
  && rsum.occupancy === Math.round((rsum.reservations / (rsum.classes * 6)) * 1000) / 10
  && (rsum.attended + rsum.noShow === 0 ? rsum.attendance === null : rsum.attendance === Math.round((rsum.attended / (rsum.attended + rsum.noShow)) * 1000) / 10)
  && ["byWeek", "byWeekday", "byHour", "byTeacher", "byType"].every((k) => rst[k].reduce((n, r) => n + r.classes, 0) === rsum.classes && rst[k].reduce((n, r) => n + r.reservations, 0) === rsum.reservations)
  && rst.byPlatform.reduce((n, r) => n + r.reservations, 0) === rsum.reservations && rst.classes.length === rsum.classes, rsum);
const slots = (await admin("GET", "/admin/finance/schedule")).body?.slots?.filter((x) => x.teacherId === meli) ?? [];
await admin("POST", `/admin/finance/schedule/${slots[0].id}/remove`);
check("removing a slot keeps it gone from the timetable", (await admin("GET", "/admin/finance/schedule")).body?.slots?.filter((x) => x.teacherId === meli).length === slots.length - 1);
const restoredPay = await admin("POST", `/admin/finance/payments/${pay.body.id}/void`);
check("voided payments can be restored (Deshacer)", restoredPay.status === 200 && (await admin("POST", `/admin/finance/payments/${pay.body.id}/restore`)).status === 200);

// ---------- payroll amounts: specific class pay, extra amounts, paying more ----------
// One week of the far-past test month, with teachers of their own so nothing else moves the numbers.
const W = dayIn(mondayIn + 14), Wb = dayIn(mondayIn + 15), Wc = dayIn(mondayIn + 16), Wn = dayIn(mondayIn + 21);
const amBoard = async (who, week = W) => (await admin("GET", `/admin/finance/payroll?week=${week}`)).body?.teachers?.find((x) => x.id === who);
const sofi = await mkTeacher("Sofi", "per_class_tiered"), dani = await mkTeacher("Dani", "per_class_tiered"), flat = await mkTeacher("Fija", "per_class_flat", 30000);
const am0 = await admin("POST", "/admin/finance/classes", { teacherId: sofi, date: W, time: "18:00", people: 0 });
await admin("POST", "/admin/finance/classes", { teacherId: sofi, date: W, time: "19:00", people: 3 });
check("amounts: the tiers give her week ($100 + $200)", (await amBoard(sofi))?.weekCents === 30000 && (await amBoard(sofi)).pendingCents === 30000, await amBoard(sofi));
const am2 = await admin("POST", "/admin/finance/classes", { teacherId: sofi, date: Wb, time: "07:00", people: 2, payCents: 40000 });
const am2Item = (await amBoard(sofi))?.days?.find((x) => x.date === Wb)?.items?.find((k) => k.id === am2.body?.id);
check("amounts: a class recorded with a specific amount pays exactly that", am2.body?.payCents === 40000 && am2Item?.custom === true && am2Item.payCents === 40000 && (await amBoard(sofi)).weekCents === 70000, [am2.body, am2Item]);
check("amounts: a specific amount must be money", (await admin("POST", "/admin/finance/classes", { teacherId: sofi, date: Wb, time: "08:00", people: 2, payCents: -100 })).body?.error === "invalid_amount");
const amFix = await admin("POST", `/admin/finance/classes/${am0.body?.id}/pay`, { payCents: 25000, note: "Cubrió a Meli" });
const am0Item = (await amBoard(sofi))?.days?.find((x) => x.date === W)?.items?.find((k) => k.id === am0.body?.id);
check("amounts: changing a recorded class's amount is kept, with its reason", amFix.status === 200 && am0Item?.payCents === 25000 && am0Item.custom && am0Item.note === "Cubrió a Meli" && (await amBoard(sofi)).weekCents === 85000, [amFix.body, am0Item]);
const amBack = await admin("POST", `/admin/finance/classes/${am0.body?.id}/pay`, { payCents: null });
check("amounts: 'Volver a la tarifa' puts back what the tiers say", amBack.body?.payCents === 10000 && (await amBoard(sofi))?.weekCents === 70000, amBack.body);
check("amounts: a bad amount changes nothing", (await admin("POST", `/admin/finance/classes/${am0.body?.id}/pay`, { payCents: "400" })).status === 400 && (await amBoard(sofi))?.weekCents === 70000);
check("amounts: reception cannot change what a class pays", (await staff("POST", `/admin/finance/classes/${am0.body?.id}/pay`, { payCents: 50000 })).status === 403);
const amc = await admin("POST", "/admin/finance/classes", { teacherId: sofi, date: Wb, time: "09:00", cancelled: true });
check("amounts: a cancelled class cannot be given an amount", (await admin("POST", `/admin/finance/classes/${amc.body?.id}/pay`, { payCents: 20000 })).status === 409);
// Sofi's case: she was owed $700 and got $800; the $100 is part of her pay.
await admin("POST", "/admin/finance/extras", { teacherId: sofi, date: Wc, amountCents: 10000, concept: "Ajuste de pago" });
await admin("POST", "/admin/finance/payments/batch", { date: Wc, weekStart: W, payments: [{ teacherId: sofi, amountCents: 80000, method: "transfer", paidFrom: "SLOU" }] });
const sofiPaid = await amBoard(sofi);
check("amounts: paying more as 'part of her pay' makes the week match what she got", sofiPaid?.weekCents === 80000 && sofiPaid.paidCents === 80000 && sofiPaid.pendingCents === 0 && sofiPaid.creditCents === 0
  && sofiPaid.days.find((x) => x.date === Wc)?.items?.some((k) => k.kind === "extra" && k.payCents === 10000 && k.note === "Ajuste de pago"), sofiPaid);
// Paying more as an advance: it is shown in her favor and used by her next class.
await admin("POST", "/admin/finance/classes", { teacherId: dani, date: W, time: "07:00", people: 3 });
await admin("POST", "/admin/finance/payments", { teacherId: dani, date: W, amountCents: 30000, method: "cash", paidFrom: "SLOU" });
const daniAdv = await amBoard(dani);
check("amounts: an advance is shown in her favor, not lost", daniAdv?.weekCents === 20000 && daniAdv.pendingCents === 0 && daniAdv.creditCents === 10000 && daniAdv.paidCents === 30000, daniAdv);
await admin("POST", "/admin/finance/classes", { teacherId: dani, date: Wc, time: "07:00", people: 1 });
const daniNext = await amBoard(dani);
check("amounts: her next class uses up the advance first", daniNext?.weekCents === 40000 && daniNext.pendingCents === 10000 && daniNext.creditCents === 0, daniNext);
// Dani's case: $1,300 more that is not a class.
const amEx = await admin("POST", "/admin/finance/extras", { teacherId: dani, date: Wb, amountCents: 130000, concept: "Nuevo local" });
const daniEx = await amBoard(dani);
check("amounts: an extra amount adds to her week and to what she is owed", amEx.status === 200 && daniEx?.weekCents === 170000 && daniEx.pendingCents === 140000
  && daniEx.days.find((x) => x.date === Wb)?.cents === 130000, daniEx);
const daniMonth = (await admin("GET", `/admin/finance/teachers?month=${fm}`)).body?.teachers?.find((x) => x.id === dani);
check("amounts: the month view counts the extra as earned, not as a class", daniMonth?.earnedCents === 170000 && daniMonth.classes === 2 && daniMonth.owedCents === 140000, daniMonth);
const daniSummary = (await admin("GET", `/admin/finance/summary?month=${fm}`)).body;
const daniEarned = daniSummary?.earnedByTeacher?.find((x) => x.name === `Dani ${run}`);
check("amounts: the month statement counts it in what she earned", daniEarned?.cents === 170000 && daniEarned.classes === 2, daniSummary?.earnedByTeacher);
check("amounts: an extra needs an amount and a reason", (await admin("POST", "/admin/finance/extras", { teacherId: dani, date: Wb, amountCents: 0, concept: "x" })).status === 400
  && (await admin("POST", "/admin/finance/extras", { teacherId: dani, date: Wb, amountCents: 100, concept: " " })).status === 400
  && (await admin("POST", "/admin/finance/extras", { teacherId: "nope", date: Wb, amountCents: 100, concept: "x" })).status === 404);
check("amounts: reception cannot add extra amounts", (await staff("POST", "/admin/finance/extras", { teacherId: dani, date: Wb, amountCents: 100, concept: "x" })).status === 403);
await admin("POST", `/admin/finance/extras/${amEx.body?.id}/void`);
check("amounts: voiding an extra takes it off", (await amBoard(dani))?.pendingCents === 10000);
await admin("POST", `/admin/finance/extras/${amEx.body?.id}/restore`);
check("amounts: 'Deshacer' brings it back", (await amBoard(dani))?.pendingCents === 140000);
await admin("POST", "/admin/finance/payments/batch", { date: Wc, weekStart: W, payments: [{ teacherId: dani, amountCents: 140000, method: "transfer", paidFrom: "SLOU" }] });
check("amounts: paying what the board says settles it", (await amBoard(dani))?.pendingCents === 0 && (await amBoard(dani)).paidCents === 170000);
// An extra in a later week belongs to that week, not this one.
await admin("POST", "/admin/finance/extras", { teacherId: sofi, date: Wn, amountCents: 5000, concept: "Bono" });
check("amounts: next week's extra stays out of this week", (await amBoard(sofi))?.pendingCents === 0 && (await amBoard(sofi)).earlierCents === 0 && (await amBoard(sofi, Wn))?.pendingCents === 5000);
// Flat rate: a specific amount, then amBack to the rate; $0 for a courtesy class.
const amf1 = await admin("POST", "/admin/finance/classes", { teacherId: flat, date: W, time: "10:00", people: 4, payCents: 15000 });
const amf2 = await admin("POST", "/admin/finance/classes", { teacherId: flat, date: W, time: "11:00", people: 4, payCents: 0 });
check("amounts: a flat-rate class can pay a specific amount, even $0", amf1.body?.payCents === 15000 && amf2.body?.payCents === 0 && (await amBoard(flat))?.weekCents === 15000, [amf1.body, amf2.body]);
check("amounts: back to the flat rate", (await admin("POST", `/admin/finance/classes/${amf1.body?.id}/pay`, { payCents: null })).body?.payCents === 30000 && (await amBoard(flat))?.weekCents === 30000);
const amt = (await admin("POST", "/admin/finance/classes", { teacherId: sofi, date: Wc, time: "20:00", payCents: 30000 })).body;
check("amounts: with a specific amount a tiered class does not need the head count", amt?.payCents === 30000, amt);

// ---------- on-the-hour timetable & unpaid partner ----------
const brania = await mkTeacher("Brania", "per_class_flat", 0);
check("a partner can teach with no pay (flat $0)", !!brania);
check("weekly pay still needs an amount", (await admin("POST", "/admin/finance/teachers", { name: `Sin sueldo ${run}`, scheme: "weekly_fixed", rateCents: 0 })).body?.error === "invalid_rate");
const many = await admin("POST", "/admin/finance/schedule", { teacherId: brania, weekdays: [1, 3, 5], times: ["07:00", "08:00"] });
const again2 = await admin("POST", "/admin/finance/schedule", { teacherId: brania, weekdays: [1, 3, 5], times: ["07:00", "08:00"] });
check("days x hours land in one call, and repeating adds nothing", many.body?.added === 6 && again2.body?.added === 0, [many.body, again2.body]);
check("her class records at $0", (await admin("POST", "/admin/finance/classes", { teacherId: brania, date: dayIn(10), people: 5 })).body?.payCents === 0);
await admin("POST", "/admin/finance/classes", { teacherId: brania, date: dayIn(11), people: 0 });
await admin("POST", "/admin/finance/classes", { teacherId: brania, date: dayIn(12), cancelled: true });
const braniaRow = (await admin("GET", `/admin/finance/teachers?month=${fm}`)).body?.teachers?.find((x) => x.id === brania);
check("partner savings: her classes valued at the standard rate ($200 + $100 + $0)", braniaRow?.savedCents === 30000 && braniaRow.savedAllCents === 30000 && braniaRow.owedCents === 0, braniaRow);
const savedSum = (await admin("GET", `/admin/finance/summary?month=${fm}`)).body?.partnerSavings?.find((r) => r.name === `Brania ${run}`);
check("statement shows the partner savings, cancelled class not counted", savedSum?.cents === 30000 && savedSum.classes === 2, savedSum);
check("paid teachers carry no savings figure", (await admin("GET", `/admin/finance/teachers?month=${fm}`)).body?.teachers?.find((x) => x.id === meli)?.savedCents === null);

// ---------- per-class client (Koltin) ----------
const koltinSlot = await admin("POST", "/admin/finance/schedule", { teacherId: jess, weekdays: [weekday], times: ["10:00"], sourceId: "src-koltin" });
check("a timetable slot can belong to Koltin", koltinSlot.body?.added === 1, koltinSlot.body);
check("an unknown client is rejected", (await admin("POST", "/admin/finance/schedule", { teacherId: jess, weekdays: [1], times: ["11:00"], sourceId: "nope" })).body?.error === "source_not_found");
const kSlot = (await staff("GET", "/staff/classes/day")).body?.slots?.find((x) => x.teacherId === jess && x.time === "10:00");
check("reception sees the Koltin tag on the slot", kSlot?.client === "Koltin", kSlot);
await staff("POST", "/staff/classes", { scheduleId: kSlot.slotId, teacherId: jess, date: todayIso, people: 4 });
const todayMonth = todayIso.slice(0, 7);
const kIncome = (await admin("GET", `/admin/finance/income?month=${todayMonth}`)).body?.sources?.find((x) => x.id === "src-koltin");
check("Koltin counts its classes at $1,500 each", kIncome?.classRateCents === 150000 && kIncome.classes >= 1, kIncome);
const kSum = (await admin("GET", `/admin/finance/summary?month=${todayMonth}`)).body;
const kDeal = kSum?.clients?.find((x) => x.id === "src-koltin");
check("Koltin deal: expected = classes x rate, margin = income - teacher cost", kDeal && kDeal.expectedCents === kDeal.classes * 150000 && kDeal.marginCents === (kDeal.receivedCents || kDeal.expectedCents) - kDeal.teacherCents, kDeal);
check("cost per student splits Estudio and Koltin", kSum?.groups?.some((g) => g.grp === "Koltin") && kSum.groups.some((g) => g.grp === "Estudio"), kSum?.groups);

// ---------- reward shortcuts ----------
const staffRow = (await staff("GET", `/staff/customers?q=ana-${run}`)).body?.customers?.[0];
check("reception's list carries the card id and free smoothies, for the 'Canjear' link", staffRow?.publicId === anaUser.publicId && typeof staffRow.rewardsAvailable === "number", staffRow);

// Reception-issued login codes are retired, including for older app installs.
check("reception cannot issue retired login codes", (await staff("POST", "/staff/recovery", { publicId: anaUser.publicId })).status === 404);
check("retired login codes cannot authenticate", (await anon("POST", "/recover", { token: "retired" })).status === 404);
const signInCode = await newPhone("POST", "/auth/code/send", { channel: "email", to: anaUser.email });
const signedInAgain = await newPhone("POST", "/auth/code/verify", { channel: "email", to: anaUser.email, code: signInCode.body?.devCode });
check("a new phone signs into the existing customer by verified email", signedInAgain.status === 200 && signedInAgain.body?.user?.id === anaUser.id, signedInAgain);
check("email sign-in keeps the other phone session", (await ana("GET", "/me")).status === 200);

// ---------- WhatsApp follow-ups from Fitune (First Time) ----------
const initialCatalog = (await admin("GET", "/staff/catalog")).body.products;
let initialPack = initialCatalog.find(p => p.name === "SLOU First Time");
if (!initialPack) initialPack = (await admin("POST", "/staff/catalog", { name: "SLOU First Time", category: "other", priceCents: 50000, package: { days: 14, credits: 2 } })).body.product;
await admin("PATCH", `/admin/packages/rules/${initialPack.id}`, { rules: { firstPurchaseOnly: true } });
const fu_fd = (n) => new Date(Date.now() - 6 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10); // studio day, n days ago
const fu_ftA = `ft-a-${run}@slou.test`, fu_ftB = `ft-b-${run}@slou.test`;
const fu_packsRows = [{ email: fu_ftA, name: `Lucía F${run}`, membership: "SLOU First Time", purchasedOn: fu_fd(3), frequency: "2 semanas" }];
const fu_visitRows = [
  { email: fu_ftA, name: `Lucía F${run}`, phone: `+52${phone(8)}`, classDate: fu_fd(2), classTime: "07:00", className: "Morning Pulse", status: "attended", payment: "SLOU First Time" },
  { email: fu_ftB, name: `Rosa R${run}`, phone: "", classDate: fu_fd(1), classTime: "11:00", className: "Balance", status: "attended", payment: "SLOU First Time" },
];
check("reception cannot import from Fitune", (await staff("POST", "/admin/fitune/import", { kind: "packs", rows: fu_packsRows })).status === 403);
const fu_prev = await admin("POST", "/admin/fitune/import", { kind: "packs", rows: fu_packsRows, commit: false });
check("Fitune import previews without writing", fu_prev.body?.newContacts === 1 && fu_prev.body.packages === 1 && (await admin("GET", "/staff/messages/queue")).body?.items?.every((i) => i.lastName !== `F${run}`), fu_prev.body);
await admin("POST", "/admin/fitune/import", { kind: "packs", rows: fu_packsRows, commit: true });
const fu_visImp = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: fu_visitRows, commit: true });
check("attendance import links classes and finds phones", fu_visImp.body?.visits === 2 && fu_visImp.body.withoutPhone === 1, fu_visImp.body);
const fu_cp = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [{ email: `cp-${run}@slou.test`, name: `Carla CP${run}`, phone: `+5255${String(Date.now()).slice(-8)}`, classDate: fu_fd(4), classTime: "07:00", className: "Pulse", status: "attended", payment: "ClassPass" }], commit: true });
const fu_cpUser = (await staff("GET", `/staff/search?q=${encodeURIComponent(`CP${run}`)}`)).body?.members?.[0];
const fu_cpVisit = fu_cpUser && (await staff("GET", `/staff/customers/${fu_cpUser.id}/profile`)).body?.visits?.find((v) => v.date === fu_fd(4));
check("a ClassPass class keeps its platform (not 'Cortesía') in her profile", fu_cp.status === 200 && fu_cpVisit?.platform === "classpass", fu_cpVisit ?? fu_cp.body);
const fu_q1 = (await staff("GET", "/staff/messages/queue")).body?.items ?? [];
const fu_lucia = fu_q1.find((i) => i.lastName === `F${run}`);
check("after her 1st class she is due a reminder with the expiry (purchase + 2 weeks)", fu_lucia?.step === 1 && fu_lucia.expiresOn === fu_fd(3 - 14) && !fu_lucia.expiresApprox && fu_lucia.waUrl?.startsWith(`https://wa.me/52${phone(8)}?text=`) && /Lucía/.test(fu_lucia.text), fu_lucia);
const fu_rosa = fu_q1.find((i) => i.lastName === `R${run}`);
check("someone without a phone shows up with no link", fu_rosa && fu_rosa.phone === null && fu_rosa.waUrl === null && fu_rosa.expiresApprox === true, fu_rosa);
const fu_homeFu = (await staff("GET", "/staff/home")).body?.alerts?.find((a) => a.href === "/staff/mensajes");
check("home tells reception there are follow-ups", fu_homeFu && /First Time/.test(fu_homeFu.text), fu_homeFu);
const fu_sentLog = await staff("POST", "/staff/messages/log", { userId: fu_lucia.userId, templateKey: fu_lucia.templateKey, triggerKey: fu_lucia.triggerKey, text: fu_lucia.text, status: "sent" });
check("sending records it and it leaves the queue", fu_sentLog.status === 200 && !(await staff("GET", "/staff/messages/queue")).body.items.some((i) => i.triggerKey === fu_lucia.triggerKey));
const fu_prof = await staff("GET", `/staff/customers/${fu_lucia.userId}/profile`);
check("the profile carries her contact data, for the app to edit it", fu_prof.body?.phone && fu_prof.body.email && "firstName" in fu_prof.body && "marketingOptIn" in fu_prof.body, fu_prof.body);
check("client profile: package with classes used, attendance and the message sent", fu_prof.status === 200 && fu_prof.body.packages?.length === 1 && fu_prof.body.packages[0].used === 1 && fu_prof.body.totals?.attended === 1 && fu_prof.body.visits?.[0]?.className === "Morning Pulse" && fu_prof.body.messages?.length === 1, fu_prof.body);
check("without a staff session the profile is closed", [401, 403].includes((await anon("GET", `/staff/customers/${fu_lucia.userId}/profile`)).status));
check("the same follow-up cannot be logged twice", (await staff("POST", "/staff/messages/log", { userId: fu_lucia.userId, triggerKey: fu_lucia.triggerKey, text: "x", status: "sent" })).status === 409);
await staff("POST", `/staff/messages/${fu_sentLog.body.id}/void`);
check("'Deshacer' puts it back in the queue", (await staff("GET", "/staff/messages/queue")).body.items.some((i) => i.triggerKey === fu_lucia.triggerKey));
await staff("PATCH", `/staff/customers/${fu_lucia.userId}`, { firstName: "Lucía", lastName: `F${run}`, phone: phone(8), email: fu_ftA, marketingOptIn: true });
const fu_reImp = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [...fu_visitRows, { ...fu_visitRows[0], classDate: fu_fd(0), classTime: "08:00", className: "Strength" }], commit: true });
const fu_q2 = (await staff("GET", "/staff/messages/queue")).body?.items ?? [];
const fu_lucia2 = fu_q2.find((i) => i.userId === fu_lucia.userId);
check("re-import adds only the new class; after her 2nd she gets the 'how did it go' message instead", fu_reImp.body?.newContacts === 0 && fu_reImp.body.packages === 0 && fu_lucia2?.step === 2 && fu_lucia2.templateKey === "first_time_after_2" && fu_q2.filter((i) => i.userId === fu_lucia.userId).length === 1, { fu_reImp: fu_reImp.body, fu_lucia2 });
const fu_savedPhone = await staff("POST", "/staff/messages/phone", { userId: fu_rosa.userId, phone: phone(9) });
check("reception adds the missing phone and the link appears", fu_savedPhone.status === 200 && (await staff("GET", "/staff/messages/queue")).body.items.find((i) => i.userId === fu_rosa.userId)?.waUrl?.includes(phone(9)));
const fu_tplPut = await admin("PUT", "/admin/messages/templates/first_time_after_2", { body: "Hola {nombre}, ¿cómo te fue en {clase}?" });
check("admin edits a message and the queue uses it", fu_tplPut.status === 200 && (await staff("GET", "/staff/messages/queue")).body.items.find((i) => i.userId === fu_lucia.userId)?.text === "Hola Lucía, ¿cómo te fue en Strength?");
const fu_claimer = client();
const fu_unverified = await register(fu_claimer, { firstName: "Lucía", lastName: `F${run}`, phone: phone(8), email: fu_ftA });
check("unverified /register cannot claim an imported Fitune contact", fu_unverified.status === 409 && !fu_unverified.body?.user, fu_unverified.body);
const fu_code = await fu_claimer("POST", "/auth/code/send", { channel: "email", to: fu_ftA });
const fu_ticket = await fu_claimer("POST", "/auth/code/verify", { channel: "email", to: fu_ftA, code: fu_code.body?.devCode });
const fu_claim = await fu_claimer("POST", "/auth/complete", { ticket: fu_ticket.body?.ticket, firstName: "Lucía", lastName: `F${run}`, phone: phone(8), privacyAccepted: true, marketingOptIn: false });
check("a Fitune contact proving her email via OTP claims her row securely", fu_claim.status === 200 && fu_claim.body?.user?.id === fu_lucia.userId, fu_claim.body);
check("someone else cannot fu_claim it with only the phone", (await register(client(), { firstName: "X", phone: phone(9), email: `otra-${run}@slou.test` })).status === 409);

// Active sessions management, security headers, device token rotation, and passkey challenge endpoints
const secRes = await fetch(`${BASE}/api/config`);
check("responses include HTTP security headers", secRes.headers.get("x-content-type-options") === "nosniff" && secRes.headers.get("x-frame-options") === "DENY" && secRes.headers.get("referrer-policy") === "strict-origin-when-cross-origin");
const sessAdmin2 = client();
await staffLogin(sessAdmin2, "admin@slou.test");
const sessList = await admin("GET", "/auth/sessions");
check("active sessions endpoint lists current and other sessions", sessList.status === 200 && sessList.body?.sessions?.some((s) => s.current) && sessList.body.sessions.some((s) => !s.current), sessList.body);
const rev = await admin("POST", "/auth/sessions/revoke-others", {});
check("revoking other sessions signs out the second admin device", rev.status === 200 && rev.body?.revoked >= 1 && (await sessAdmin2("GET", "/me")).status === 401, rev.body);
const pkOpt = await anon("POST", "/auth/passkeys/login/options", {});
check("passkey login options return challengeId and discoverable rpId", pkOpt.status === 200 && !!pkOpt.body?.challengeId && !!pkOpt.body?.options?.rpId, pkOpt.body);
const pkMiss = await anon("POST", "/auth/passkeys/login/verify", { challengeId: pkOpt.body?.challengeId, response: { id: "nonexistent-cred-id" } });
check("unknown passkey credential returns explicit 404 for Signal API", pkMiss.status === 404 && pkMiss.body?.error === "passkey_not_found", pkMiss.body);

// ---------- installable app (iPad home screen) ----------
const ip_manifest = await fetch(`${BASE}/manifest.webmanifest`).then((r) => r.json()).catch(() => null);
check("web app manifest: standalone, starts at / with the SLOU icons", ip_manifest?.display === "standalone" && ip_manifest.start_url === "/" && ip_manifest.icons?.length >= 3);
check("home-screen icon is served", (await fetch(`${BASE}/apple-touch-icon.png`)).headers.get("content-type")?.includes("image/png"));
const ip_redirect = await fetch(`${BASE}/api/auth/google/redirect`, { method: "POST", redirect: "manual", headers: { origin: "https://accounts.google.com", "content-type": "application/x-www-form-urlencoded" }, body: "credential=x&g_csrf_token=a" });
check("Google redirect sign-in: not blocked by the origin check, but a bad CSRF token signs nobody in", ip_redirect.status === 303 && ip_redirect.headers.get("location")?.endsWith("/staff") && !ip_redirect.headers.get("set-cookie")?.includes("session"), ip_redirect.status);

// Fitune's real CSV downloads: English/Metabase column names, and the contacts report.
const { toFituneRows: fx_rows } = await import("../src/fitune.ts");
const fx_att = fx_rows([["Fecha y hora marcada", "Status Type", "Contact", "Email", "Mobile", "Fecha y hora de clase", "Class", "Pricing Option"],
  ["Octubre 26, 2026, 11:00 AM", "Attended", "Noemi G", "n@x.mx", "525512345678", "Octubre 26, 2026, 11:00 AM", "Balance", "fitpass"]]);
check("Fitune attendance CSV with English headers is read", fx_att.kind === "attendance" && fx_att.rows[0]?.classDate === "2026-10-26" && fx_att.rows[0].classTime === "11:00" && fx_att.rows[0].payment === "fitpass", fx_att);
const fx_pk = fx_rows([["PurchasedDateTypeSPA", "Pack Membership View → Comprado Por Correo", "Pack Membership View → Usuario", "Pack Membership View → Membresía", "FrequencyTypeSPA"],
  ["Domingo, 25 de Octubre de 2026 3:40 PM", "f@x.mx", "Flor H", "12 Clases", "2 meses"]]);
check("Fitune packs CSV with Metabase headers is read", fx_pk.kind === "packs" && fx_pk.rows[0]?.purchasedOn === "2026-10-25" && fx_pk.rows[0].membership === "12 Clases" && fx_pk.rows[0].email === "f@x.mx", fx_pk);
const fx_ct = fx_rows([["Fecha de creación", "Name", "Email", "  Fecha de nacimiento", "Mobile", "Primera asistencia", "Próxima reserva"],
  ["Septiembre 29, 2026", "Ana P", "a@x.mx", "Junio 7, 1987", "9999999999", "", "Noviembre 1, 2026"]]);
check("Fitune contacts report: birthday (any year) and next booking", fx_ct.kind === "contacts" && fx_ct.rows[0]?.birthday === "06-07" && fx_ct.rows[0].nextBooking === "2026-11-01", fx_ct);
const fx_mail = `ct-${run}@slou.test`;
const fx_imp = await admin("POST", "/admin/fitune/import", { kind: "contacts", rows: [{ email: fx_mail, name: `Contacto C${run}`, phone: "9999999999", birthday: "06-07", nextBooking: fu_fd(-2) }], commit: true });
check("contacts import: new client, placeholder phone dropped, her next booking imported", fx_imp.body?.newContacts === 1 && fx_imp.body.visits === 1, fx_imp.body);

// Two spots in one class, the same pack twice in a day, and two accounts sharing a phone are all kept apart.
const fx_seqA = fx_rows([["Fecha y hora de clase", "Status Type", "Contact", "Email", "Mobile", "Class", "Pricing Option"],
  ["Octubre 20, 2026, 9:00 AM", "Attended", "Dos Lugares", `dos-${run}@slou.test`, "", "Balance", "fitpass"],
  ["Octubre 20, 2026, 9:00 AM", "Attended", "Dos Lugares", `dos-${run}@slou.test`, "", "Balance", "fitpass"]]);
const fx_seqImp = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: fx_seqA.rows, commit: true });
check("two spots in the same class are two visits", fx_seqA.rows[1]?.seq === "2" && fx_seqImp.body?.visits === 2, [fx_seqA.rows, fx_seqImp.body]);
const fx_sharePhone = `55${String(Date.now()).slice(-8)}`;
const fx_mom = await admin("POST", "/admin/fitune/import", { kind: "contacts", rows: [{ email: `mama-${run}@slou.test`, name: "Mamá M", phone: fx_sharePhone }], commit: true });
const fx_kid = await admin("POST", "/admin/fitune/import", { kind: "contacts", rows: [{ email: `hija-${run}@slou.test`, name: "Hija M", phone: fx_sharePhone }], commit: true });
check("two Fitune accounts with the same phone stay two clients", fx_mom.body?.newContacts === 1 && fx_kid.body?.newContacts === 1, [fx_mom.body, fx_kid.body]);

// ---------- phones: plausible, captured, checked ----------
check("placeholder phones are rejected at sign-up", (await register(client(), { firstName: "X", phone: "1234567890", email: `ph1-${run}@slou.test` })).body?.error === "invalid_phone"
  && (await register(client(), { firstName: "X", phone: "0551234567", email: `ph2-${run}@slou.test` })).body?.error === "invalid_phone");
const ph_mail = `ph-${run}@slou.test`;
await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [{ email: ph_mail, name: `SinCel P${run}`, phone: "", classDate: fu_fd(2), classTime: "08:00", className: "Pulse", status: "attended", payment: "fitpass" }], commit: true });
const ph_card = ((await staff("GET", "/staff/insights")).body?.cards ?? []).find((c) => c.key === "phones")?.people?.find((p) => p.name === `SinCel P${run}`);
check("home asks for the phone of a client who came lately without one", ph_card?.ask === "phone", ph_card);
const ph_num = `55${String(Date.now() + 7).slice(-8)}`;
check("reception saves it right there", (await staff("POST", "/staff/messages/phone", { userId: ph_card?.id, phone: ph_num })).status === 200
  && !((await staff("GET", "/staff/insights")).body?.cards ?? []).find((c) => c.key === "phones")?.people?.some((p) => p.id === ph_card?.id));
const ph_new = await register(client(), { firstName: "Nueva", lastName: `V${run}`, phone: `56${String(Date.now() + 11).slice(-8)}`, email: `pv-${run}@slou.test` });
const ph_chk = ((await staff("GET", "/staff/insights")).body?.cards ?? []).find((c) => c.key === "phone_check")?.people?.find((p) => p.id === ph_new.body?.user?.id);
check("a new card's phone is listed to check in WhatsApp", ph_chk?.ask === "check" && ph_chk.phone, ph_chk);
await staff("POST", "/staff/messages/phone-check", { userId: ph_chk?.id, status: "invalid" });
check("a phone that does not exist is asked again, and can be replaced", ((await staff("GET", "/staff/insights")).body?.cards ?? []).find((c) => c.key === "phone_check")?.people?.every((p) => p.id !== ph_chk?.id)
  && (await staff("POST", "/staff/messages/phone", { userId: ph_chk?.id, phone: `57${String(Date.now() + 13).slice(-8)}` })).status === 200);
const ins_goal = (await staff("GET", "/staff/insights")).body?.goal;
check("First Time goal: rate against 33 %", ins_goal?.target === 0.33 && ins_goal.total > 0 && ins_goal.rate >= 0 && ins_goal.rate <= 1, ins_goal);

// ---------- "Clientas" on the home screen ----------
const in_mail = (k) => `in-${k}-${run}@slou.test`;
const in_v = (k, daysAgo, status = "attended", time = "08:00") => ({ email: in_mail(k), name: `${k} I${run}`, phone: "", classDate: fu_fd(daysAgo), classTime: time, className: "Pilates", status, payment: "Pack 8" });
const in_rows = [
  in_v("Nueva", 0, "booked", "21:00"),
  ...[7, 6, 5, 4, 3, 2, 1].map((d) => in_v("Racha", d)),
  in_v("Dos", 2), in_v("Dos", 1),
  ...[1, 8, 15, 22, 29].map((d) => in_v("Constante", d)),
  in_v("Perdida", 20), in_v("Perdida", 25), in_v("Perdida", 30),
  ...[3, 10, 17].map((d) => in_v("SinSmoothie", d)),
];
await admin("POST", "/admin/fitune/import", { kind: "packs", rows: [{ email: in_mail("FT"), name: `FT I${run}`, membership: "SLOU First Time", purchasedOn: fu_fd(10), frequency: "2 semanas" }], commit: true });
in_rows.push({ ...in_v("FT", 9), payment: "SLOU First Time" }, { ...in_v("FT", 5), payment: "SLOU First Time" });
// Same start, then she kept coming with a membership bought before the report's period.
await admin("POST", "/admin/fitune/import", { kind: "packs", rows: [{ email: in_mail("FTV"), name: `FTV I${run}`, membership: "SLOU First Time", purchasedOn: fu_fd(12), frequency: "2 semanas" }], commit: true });
in_rows.push({ ...in_v("FTV", 11), payment: "SLOU First Time" }, { ...in_v("FTV", 8), payment: "SLOU First Time" }, { ...in_v("FTV", 4), payment: "SLOU Membership" });
const in_imp = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: in_rows, commit: true });
// A card customer who buys a lot and booked tomorrow; she is also 1 stamp from her free smoothie.
const in_vipReg = await register(client(), { firstName: "Vip", lastName: `I${run}`, phone: phone(4), email: in_mail("Vip"), marketingOptIn: true });
await sell(staff, { customerPublicId: in_vipReg.body?.user?.publicId, items: [{ productId: verde.id, qty: 23 }], paymentMethod: "card" });
await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [in_v("Vip", -1, "booked", "09:00")], commit: true });
// Buys smoothies, never took a class.
const in_shopReg = await register(client(), { firstName: "Tienda", lastName: `I${run}`, phone: phone(0), email: in_mail("Tienda") });
await sell(staff, { customerPublicId: in_shopReg.body?.user?.publicId, items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" });
await sell(staff, { customerPublicId: in_shopReg.body?.user?.publicId, items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" });
check("insights: test attendance imported", in_imp.status === 200, in_imp.body);
check("customers cannot read insights", (await newPhone("GET", "/staff/insights")).status === 403);
// A First Time bought today, one class used so far.
await admin("POST", "/admin/fitune/import", { kind: "packs", rows: [{ email: in_mail("FTN"), name: `FTN I${run}`, membership: "SLOU First Time", purchasedOn: fu_fd(0), frequency: "2 semanas" }], commit: true });
await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [{ ...in_v("FTN", 0), payment: "SLOU First Time" }], commit: true });
const in_cards = (await staff("GET", "/staff/insights")).body?.cards ?? [];
const in_card = (key) => in_cards.find((c) => c.key === key);
const in_has = (key, who) => in_card(key)?.people?.find((p) => p.name === `${who} I${run}`);
check("home shows only the essential client cards", in_cards.every((c) => ["ft_month", "renew", "phones", "phone_check", "import"].includes(c.key)), in_cards.map((c) => c.key));
check("bought First Time this month, with how many classes she used", /1 de 2 clases/.test(in_has("ft_month", "FTN")?.note ?? "") && !/volvió/.test(in_has("ft_month", "FTN").note), in_card("ft_month"));
if (fu_fd(12).slice(0, 7) === todayIso.slice(0, 7)) check("this month's buyer who came back is marked", /volvió a comprar/.test(in_has("ft_month", "FTV")?.note ?? ""), in_has("ft_month", "FTV"));
check("Inicio no longer lists who did not buy again after First Time (it is a chart in Estadísticas)", !in_card("ft_lost"), in_cards.map((c) => c.key));
check("came back with a membership after First Time: no follow-up message", !((await staff("GET", "/staff/messages/queue")).body?.items ?? []).some((i) => i.lastName === `I${run}` && i.firstName === "FTV"));
check("no 'import from Fitune' card when there is recent attendance", !in_card("import"));
await admin("POST", "/admin/fitune/import", { kind: "packs", rows: [{ email: in_mail("Ren"), name: `Ren I${run}`, membership: "4 Clases", purchasedOn: fu_fd(20), expiresOn: fu_fd(-3), frequency: "1 mes" }], commit: true });
await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [3, 6, 9].map((d) => ({ ...in_v("Ren", d), payment: "4 Clases" })), commit: true });
const in_ren = ((await staff("GET", "/staff/insights")).body?.cards ?? []).find((c) => c.key === "renew")?.people?.find((p) => p.name === `Ren I${run}`);
check("renewal: one class left of her 4 and it expires soon, with a WhatsApp offer", /queda 1 clase/.test(in_ren?.note ?? "") && in_ren.triggerKey?.startsWith("promo:renew:") && /renovarlo/.test(in_ren.text), in_ren);
const in_inRenew = async () => ((await staff("GET", "/staff/insights")).body?.cards ?? []).find((c) => c.key === "renew")?.people?.some((p) => p.id === in_ren.id);
const in_skip = await staff("POST", "/staff/messages/log", { userId: in_ren.id, triggerKey: in_ren.triggerKey, text: in_ren.text, status: "skipped" });
check("after 'Omitir' she leaves the card", in_skip.status === 200 && !(await in_inRenew()), in_skip.body);
await staff("POST", `/staff/messages/${in_skip.body.id}/void`);
check("'Deshacer' brings her back", await in_inRenew());

// ---------- class packages sold at the counter ----------
const pk = await staff("POST", "/staff/catalog", { name: `8 Clases ${run}`, category: "other", priceCents: 120000, package: { credits: 8, days: 30 } });
check("a class package is created with its terms", pk.status === 200 && pk.body.product.package?.credits === 8 && pk.body.product.package.days === 30 && pk.body.product.group === "Paquetes de clases" && !pk.body.product.trackStock, pk.body);
check("a package must say how long it lasts", (await staff("POST", "/staff/catalog", { name: `Malo ${run}`, category: "other", priceCents: 1, package: { credits: 8 } })).body?.error === "invalid_package");
const pkUnl = await staff("POST", "/staff/catalog", { name: `Mensualidad ${run}`, category: "other", priceCents: 150000, package: { credits: null, days: 30 } });
check("a package without classes is unlimited", pkUnl.body?.product?.package?.credits === null);
check("selling a package needs the client", (await sell(staff, { items: [{ productId: pk.body.product.id, qty: 1 }], paymentMethod: "card" })).body?.error === "package_needs_customer");
const pkSale = await sell(staff, { customerPublicId: anaUser.publicId, items: [{ productId: pk.body.product.id, qty: 1 }, { productId: verde.id, qty: 1 }], paymentMethod: "card" });
const pkProf = await staff("GET", `/staff/customers/${anaUser.id}/profile`);
const pkMine = pkProf.body?.packages?.find((p) => p.name === `8 Clases ${run}`);
check("the package sold lands in her profile: 8 classes, 30 days, active", pkSale.status === 200 && pkSale.body.stampsAdded === 1 && pkMine?.credits === 8 && pkMine.left === 8 && pkMine.state === "active" && pkMine.purchasedOn === fu_fd(0) && pkMine.expiresOn === fu_fd(-29), { sale: pkSale.body, pkMine });
check("her profile shows the counter purchase", pkProf.body?.sales?.some((x) => /8 Clases/.test(x.items)) && pkProf.body.totals.spentCents >= 120000, pkProf.body?.totals);
await staff("POST", `/staff/sales/${pkSale.body.sale.id}/void`, { reason: "prueba" });
check("voiding the sale takes the package back", !(await staff("GET", `/staff/customers/${anaUser.id}/profile`)).body?.packages?.some((p) => p.name === `8 Clases ${run}`));
check("a package cannot become a smoothie", (await admin("PATCH", `/staff/catalog/${pk.body.product.id}`, { category: "smoothie" })).body?.error === "invalid_package");

// ---------- timetable changes with a date ----------
const tt = (await admin("GET", "/admin/finance/teachers")).body?.teachers?.[0];
const ttFrom = fu_fd(-7), ttWd = ((new Date(`${ttFrom}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
await admin("POST", "/admin/finance/schedule", { teacherId: tt.id, weekdays: [ttWd], times: ["21:00"], startsOn: ttFrom });
const ttSlot = (await admin("GET", "/admin/finance/schedule")).body?.slots?.find((x) => x.teacherId === tt.id && x.time === "21:00" && x.weekday === ttWd);
const dayHas = async (d) => JSON.stringify((await staff("GET", `/staff/classes/day?date=${d}`)).body ?? {}).includes(ttSlot?.id ?? "none");
check("a slot that starts on a date shows from that day only", ttSlot?.startsOn === ttFrom && (await dayHas(ttFrom)) && !(await dayHas(fu_fd(0))), ttSlot);
await admin("POST", `/admin/finance/schedule/${ttSlot.id}/remove`, { lastDay: fu_fd(-14) });
check("a slot removed with a last day stays until then", (await dayHas(fu_fd(-14))) && !(await dayHas(fu_fd(-21))) && (await admin("GET", "/admin/finance/schedule")).body?.slots?.find((x) => x.id === ttSlot.id)?.endsOn === fu_fd(-14));
await admin("POST", `/admin/finance/schedule/${ttSlot.id}/remove`);

// ---------- timetable board: move and reassign ----------
const tts = (await admin("GET", "/admin/finance/teachers")).body?.teachers ?? [];
const [mvA, mvB] = [tts[0], tts[1]];
await admin("POST", "/admin/finance/schedule", { teacherId: mvA.id, weekdays: [1], times: ["22:00"] });
await admin("POST", "/admin/finance/schedule", { teacherId: mvB.id, weekdays: [3], times: ["22:00"] });
const mvList = async () => (await admin("GET", "/admin/finance/schedule")).body?.slots ?? [];
const slotA = (await mvList()).find((x) => x.teacherId === mvA.id && x.weekday === 1 && x.time === "22:00");
const slotB = (await mvList()).find((x) => x.teacherId === mvB.id && x.weekday === 3 && x.time === "22:00");
check("reception cannot move classes", (await staff("POST", `/admin/finance/schedule/${slotA.id}/move`, { weekday: 2 })).status === 403);
const mv1 = await admin("POST", `/admin/finance/schedule/${slotA.id}/move`, { weekday: 2, time: "22:00" });
check("dragging a class with no history moves it in place", mv1.body?.changed && mv1.body.id === slotA.id && (await mvList()).some((x) => x.id === slotA.id && x.weekday === 2), mv1.body);
check("a class cannot land on an hour that already has one", (await admin("POST", `/admin/finance/schedule/${slotA.id}/move`, { weekday: 3, time: "22:00" })).body?.error === "slot_taken");
check("adding a class on a taken hour is refused", (await admin("POST", "/admin/finance/schedule", { teacherId: mvA.id, weekdays: [3], times: ["22:00"] })).body?.error === "slot_taken");
const mv2 = await admin("POST", `/admin/finance/schedule/${slotB.id}/move`, { teacherId: mvA.id, from: fu_fd(-7) });
const mvB2 = (await mvList()).find((x) => x.id === slotB.id);
const mvB3 = (await mvList()).find((x) => x.id === mv2.body?.id);
check("dropping a teacher with a future date: the old one keeps it until the day before, the new one from that day", mv2.body?.changed && mvB2?.teacherId === mvB.id && mvB2.endsOn === fu_fd(-6) && mvB3?.teacherId === mvA.id && mvB3.startsOn === fu_fd(-7), { mvB2, mvB3 });
check("a change cannot start in the past", (await admin("POST", `/admin/finance/schedule/${slotA.id}/move`, { weekday: 4, from: fu_fd(3) })).body?.error === "invalid_date");
await admin("POST", `/admin/finance/schedule/${slotA.id}/remove`);
await admin("POST", `/admin/finance/schedule/${slotB.id}/remove`);
await admin("POST", `/admin/finance/schedule/${mv2.body?.id}/remove`);

// ---------- Phase 2: bookings ----------
const bkPhone = (k) => `56${phoneSeed}${k}`;
const tomorrow = fu_fd(-1);
const bkTeacher = (await admin("GET", "/admin/finance/teachers")).body.teachers[0];
await staff("POST", "/staff/classes/extra", { date: tomorrow, time: "21:00", teacherId: bkTeacher.id });
const bkAna = client();
const bkReg = await register(bkAna, { firstName: "Reserva", lastName: `B${run}`, phone: bkPhone(0), email: `reserva-${run}@slou.test` });
const bkMe = bkReg.body?.user;
check("booking: client calendar is closed until the admin opens it", (await bkAna("GET", "/me/schedule")).body?.open === false && (await bkAna("POST", "/me/bookings", { date: tomorrow, time: "21:00" })).body?.error === "booking_closed");
check("reception cannot change booking rules", (await staff("PUT", "/admin/booking-settings", { clientBooking: true })).status === 403);
const bkCfg = await admin("PUT", "/admin/booking-settings", { clientBooking: true, cancelHours: 12, weeklyLimit: 0 });
check("admin opens client booking", bkCfg.body?.clientBooking === true && bkCfg.body.cancelHours === 12, bkCfg.body);
const bkCal = await bkAna("GET", "/me/schedule");
const bkClass = bkCal.body?.classes?.find((k) => k.date === tomorrow && k.time === "21:00");
check("the calendar shows tomorrow's class with 6 free beds", bkClass?.free === 6 && bkClass.mine === null, bkCal.body);
check("first booking asks for the release", (await bkAna("POST", "/me/bookings", { date: tomorrow, time: "21:00" })).body?.error === "waiver_required");
check("the release needs an explicit yes", (await bkAna("POST", "/me/waiver", {})).status === 400);
await bkAna("POST", "/me/waiver", { accept: true, notes: "Lesión leve de rodilla" });
check("without a package there are no credits", (await bkAna("POST", "/me/bookings", { date: tomorrow, time: "21:00" })).body?.error === "no_credits");
const bkPk = await staff("POST", "/staff/catalog", { name: `2 Clases ${run}`, category: "other", priceCents: 50000, package: { credits: 2, days: 30 } });
await sell(staff, { customerPublicId: bkMe.publicId, items: [{ productId: bkPk.body.product.id, qty: 1 }], paymentMethod: "cash" });
const bk1 = await bkAna("POST", "/me/bookings", { date: tomorrow, time: "21:00", bed: 3 });
check("she books bed 3 with her package", bk1.status === 200 && bk1.body.booking.bed === 3 && bk1.body.booking.status === "booked" && bk1.body.booking.package_id, bk1.body);
check("the same class twice is refused", (await bkAna("POST", "/me/bookings", { date: tomorrow, time: "21:00" })).body?.error === "already_booked");
const bkSch = (await bkAna("GET", "/me/schedule")).body;
check("her package shows 1 class left and the booking in Mis clases", bkSch.packages.find((p) => p.name === `2 Clases ${run}`)?.left === 1 && bkSch.bookings.length === 1, bkSch);
const bkHistory = (await bkAna("GET", "/me/schedule?packageHistory=1")).body;
check("package history shows the same active balance as the calendar", bkHistory.packages.some((p) => p.id === bk1.body.booking.package_id && p.left === 1) && bkHistory.history.length === 0 && bkHistory.hasMore === false, bkHistory);
const otherHistory = (await ana("GET", "/me/schedule?packageHistory=1")).body;
check("package history never lists another customer's package", ![...otherHistory.packages, ...otherHistory.history].some((p) => p.id === bk1.body.booking.package_id));
check("package history needs a customer session and a positive page", (await anon("GET", "/me/schedule?packageHistory=1")).status === 401 && (await bkAna("GET", "/me/schedule?packageHistory=0")).status === 400);
// Fill the class from reception: five more clients, one through each way of paying.
const bkUsers = [];
for (let k = 1; k <= 6; k++) {
  const r = await staff("POST", "/staff/customers", { firstName: "Cama", lastName: `${k}${run}`, phone: bkPhone(k), email: `cama${k}-${run}@slou.test` });
  bkUsers.push(r.body.customer);
}
check("bed already taken is refused", (await staff("POST", "/staff/bookings", { userId: bkUsers[0].id, date: tomorrow, time: "21:00", via: "courtesy", bed: 3 })).body?.error === "bed_taken");
const vias = ["courtesy", "fitpass", "totalpass", "wellhub", "courtesy"];
for (let k = 0; k < 5; k++) await staff("POST", "/staff/bookings", { userId: bkUsers[k].id, date: tomorrow, time: "21:00", via: vias[k] });
const bkFull = (await bkAna("GET", "/me/schedule")).body.classes.find((k) => k.date === tomorrow && k.time === "21:00");
check("six people fill the six beds", bkFull?.free === 0, bkFull);
check("a full class asks to join the waitlist", (await staff("POST", "/staff/bookings", { userId: bkUsers[5].id, date: tomorrow, time: "21:00", via: "courtesy" })).body?.error === "class_full");
const bkWait = await staff("POST", "/staff/bookings", { userId: bkUsers[5].id, date: tomorrow, time: "21:00", via: "courtesy", waitlist: true });
check("she joins the waitlist without a bed", bkWait.body?.booking?.status === "waitlist" && bkWait.body.booking.bed === null, bkWait.body);
const bkCancel = await bkAna("POST", `/me/bookings/${bk1.body.booking.id}/cancel`);
const bkRoster = (await staff("GET", `/staff/bookings/roster?date=${tomorrow}&time=21:00`)).body;
check("cancelling a day ahead is free and the waitlist takes the bed", bkCancel.body?.ok && bkCancel.body.late === false && bkRoster.bookings.find((b) => b.userId === bkUsers[5].id)?.status === "booked" && bkRoster.bookings.find((b) => b.userId === bkUsers[5].id)?.bed === 3, { bkCancel: bkCancel.body, bkRoster });
check("the roster shows the health notes and how each one pays", bkRoster.bookings.length === 6 && bkRoster.bookings.some((b) => b.via === "fitpass"), bkRoster);
check("her credit came back", (await bkAna("GET", "/me/schedule")).body.packages.find((p) => p.name === `2 Clases ${run}`)?.left === 2);
// Platform spots: a class that admits 1 Fitpass.
const bkSlotT = fu_fd(-2), bkWd = ((new Date(`${bkSlotT}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
await admin("POST", "/admin/finance/schedule", { teacherId: bkTeacher.id, weekdays: [bkWd], times: ["23:00"] });
const bkSlot = (await admin("GET", "/admin/finance/schedule")).body.slots.find((x) => x.weekday === bkWd && x.time === "23:00");
check("reception cannot set class spots", (await staff("PATCH", `/admin/classes/slot/${bkSlot.id}`, { platformCaps: { fitpass: 1 } })).status === 403);
await admin("POST", "/admin/classes/types", { name: "Form" });
await admin("PATCH", `/admin/classes/slot/${bkSlot.id}`, { className: "Form", platformCaps: { fitpass: 1 } });
await staff("POST", "/staff/bookings", { userId: bkUsers[0].id, date: bkSlotT, time: "23:00", via: "fitpass" });
check("the platform cap is respected", (await staff("POST", "/staff/bookings", { userId: bkUsers[1].id, date: bkSlotT, time: "23:00", via: "fitpass" })).body?.error === "platform_full");
check("the class shows its name", (await bkAna("GET", "/me/schedule")).body.classes.some((k) => k.date === bkSlotT && k.name === "Form"));
// Weekly limit.
await admin("PUT", "/admin/booking-settings", { weeklyLimit: 1 });
await bkAna("POST", "/me/bookings", { date: bkSlotT, time: "23:00" });
const bkSameWeek = tomorrow < bkSlotT && fu_fd(-1).slice(0, 10) && ((new Date(`${tomorrow}T00:00:00Z`).getUTCDay() + 6) % 7) < ((new Date(`${bkSlotT}T00:00:00Z`).getUTCDay() + 6) % 7);
if (bkSameWeek) check("the weekly limit stops a second class that week", (await bkAna("POST", "/me/bookings", { date: tomorrow, time: "21:00", waitlist: true })).body?.error === "weekly_limit");
await admin("PUT", "/admin/booking-settings", { weeklyLimit: 0 });
// Check-in and the class record.
const bkR2 = (await staff("GET", `/staff/bookings/roster?date=${tomorrow}&time=21:00`)).body.bookings;
await staff("POST", `/staff/bookings/${bkR2[0].id}/checkin`);
check("check-in marks her attended", (await staff("GET", `/staff/bookings/roster?date=${tomorrow}&time=21:00`)).body.bookings.find((b) => b.id === bkR2[0].id)?.status === "attended");
check("reception sees upcoming bookings in the client profile", (await staff("GET", `/staff/customers/${bkUsers[0].id}/profile`)).body?.bookings?.length >= 1);
check("the client profile shows the health notes", (await staff("GET", `/staff/customers/${bkMe.id}/profile`)).body?.healthNotes === "Lesión leve de rodilla");
const bkSet = await admin("GET", "/admin/booking-settings");
check("booking rules are readable by admin", bkSet.body?.waiverText?.length > 20, bkSet.body);
// Select her by name and check in by booking id; recording marks the rest as no-show.
const nowHour = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(11, 13) + ":00";
const bkToday = fu_fd(0);
const bkExtra = await staff("POST", "/staff/classes/extra", { date: bkToday, time: nowHour, teacherId: bkTeacher.id });
const bkArrival = await staff("POST", "/staff/bookings", { userId: bkUsers[2].id, date: bkToday, time: nowHour, via: "courtesy" });
await staff("POST", "/staff/bookings", { userId: bkUsers[3].id, date: bkToday, time: nowHour, via: "courtesy" });
const bkCheckin = await staff("POST", `/staff/bookings/${bkArrival.body.booking.id}/checkin`);
check("reception checks in a named client by booking id", bkCheckin.status === 200);
check("retired QR check-in endpoint is unavailable", (await staff("POST", "/staff/bookings/checkin-card", { publicId: bkUsers[4].publicId })).status === 404);
await staff("POST", "/staff/classes", { planId: bkExtra.body.id, teacherId: bkTeacher.id, date: bkToday, people: 1 });
const bkSettled = (await staff("GET", `/staff/bookings/roster?date=${bkToday}&time=${nowHour}`)).body.bookings;
check("recording the class marks who did not come as no-show", bkSettled.find((b) => b.userId === bkUsers[2].id)?.status === "attended" && bkSettled.find((b) => b.userId === bkUsers[3].id)?.status === "no_show", bkSettled);
const bkVisits = (await staff("GET", `/staff/customers/${bkUsers[2].id}/profile`)).body?.totals;
check("an attended booking counts as a class in her profile and reports", bkVisits?.attended === 1, bkVisits);
// Class reminders (Web Push): subscribe, the cron finds the class, and it goes out once.
check("the app gets the VAPID public key", typeof (await anon("GET", "/push/key")).body?.key === "string" && (await anon("GET", "/push/key")).body.key.length > 80);
check("subscribing needs a session", [401, 403].includes((await anon("POST", "/me/push", { endpoint: "https://127.0.0.1:9/x", keys: { p256dh: "a", auth: "b" } })).status));
check("a client subscribes this phone", (await bkAna("POST", "/me/push", { endpoint: `https://127.0.0.1:9/push-${run}`, keys: { p256dh: "BPk", auth: "au" } })).status === 200);
const rmHour = new Date(Date.now() - 6 * 3_600_000 + 3_600_000).toISOString().slice(11, 13) + ":00";
const rmDate = new Date(Date.now() - 6 * 3_600_000 + 3_600_000).toISOString().slice(0, 10);
if (rmHour !== "00:00") {
  await staff("POST", "/staff/classes/extra", { date: rmDate, time: rmHour, teacherId: bkTeacher.id });
  await staff("POST", "/staff/bookings", { userId: bkMe.id, date: rmDate, time: rmHour, via: "courtesy", bed: 4 });
  check("reception cannot run the reminders", (await staff("POST", "/admin/push/run")).status === 403);
  const rm1 = await admin("POST", "/admin/push/run");
  check("the reminder sweep finds her class within the window", rm1.body?.due >= 1, rm1.body);
  check("failed delivery remains eligible for retry", (await admin("POST", "/admin/push/run")).body?.due >= 1);
  const rmText = (await bkAna("GET", "/me/reminder")).body;
  check("the notification names her class and confirms a place without a bed number", /Tu clase de .* es a las/.test(rmText?.title ?? "") && /Tu lugar está reservado/.test(rmText?.body ?? "") && !/cama\s*\d/i.test(rmText?.body ?? ""), rmText);
}
// The iOS app: APNs device tokens, and how it signs up (no App Attest set up locally).
const iosToken = "ab".repeat(32);
check("an iPhone token needs a session", [401, 403].includes((await anon("POST", "/me/push/ios", { token: iosToken })).status));
check("a malformed iPhone token is refused", (await bkAna("POST", "/me/push/ios", { token: "not-hex" })).status === 400);
const iosOn = await bkAna("POST", "/me/push/ios", { token: iosToken, sandbox: true });
check("a client registers her iPhone for reminders", iosOn.status === 200 && iosOn.body?.configured === false, iosOn.body);
check("the same token again is not a second phone", (await bkAna("POST", "/me/push/ios", { token: iosToken, sandbox: true })).status === 200);
check("a test says when Apple's key is missing", (await bkAna("POST", "/me/push/test")).body?.apns === false);
check("and she can turn it off", (await bkAna("POST", "/me/push/ios/off", { token: iosToken })).status === 200);
check("the app may sign up with no check where Turnstile is off", cfg.body?.appSignup === "open", cfg.body);
check("the app offers Google with its own iOS client", /\.apps\.googleusercontent\.com$/.test(cfg.body?.googleIosClientId ?? "") && cfg.body.googleIosClientId !== cfg.body.googleClientId, cfg.body);
check("no App Attest challenge while App Attest is not set up", (await anon("POST", "/attest/challenge")).status === 404);
// The admin's agenda: classes with who is in each bed and her platform.
const agTo = new Date(Date.parse(`${rmDate}T12:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
const agenda = (await staff("GET", `/staff/bookings/agenda?from=${rmDate}&to=${agTo}`)).body;
check("the agenda lists the day's classes with their bookings", Array.isArray(agenda?.classes) && agenda.classes.some((k) => k.bookings.length > 0), agenda);
check("each booking in the agenda says how she pays", agenda?.classes.flatMap((k) => k.bookings).every((b) => typeof b.via === "string" && typeof b.name === "string"));
check("clients cannot read the agenda", [401, 403].includes((await bkAna("GET", "/staff/bookings/agenda")).status));
check("the agenda is at most a week", (await staff("GET", `/staff/bookings/agenda?from=2026-01-01&to=2026-03-01`)).body?.to === "2026-01-01");

// Comunidad: staff post, clients like and comment; filter, report, block, moderation.
check("clients cannot post", (await bkAna("POST", "/community/posts", { body: "hola" })).status === 403);
const post = await admin("POST", "/community/posts", { title: `Bienvenidas ${run}`, body: "Nuevo horario de noviembre", pinned: true });
check("the studio posts", post.status === 200 && typeof post.body?.id === "string", post.body);
const feed = (await bkAna("GET", "/community/posts")).body?.posts ?? [];
check("clients see the post in the feed, pinned first", feed[0]?.id === post.body.id && feed[0].pinned === true, feed[0]);
check("she likes it", (await bkAna("POST", `/community/posts/${post.body.id}/like`, { on: true })).status === 200);
check("liking twice counts once", (await bkAna("POST", `/community/posts/${post.body.id}/like`, { on: true })).status === 200 && (await bkAna("GET", `/community/posts/${post.body.id}`)).body?.post?.likes === 1);
check("an insult does not go up", (await bkAna("POST", `/community/posts/${post.body.id}/comments`, { body: "qué pendejada" })).body?.error === "comment_blocked");
const cm = await bkAna("POST", `/community/posts/${post.body.id}/comments`, { body: "¡Me encanta la clase de las 7!" });
check("she comments", cm.status === 200, cm.body);
const thread = (await bkAna("GET", `/community/posts/${post.body.id}`)).body;
check("the comment shows with a short name and as hers", thread?.comments?.[0]?.mine === true && /\.$|^\S+$/.test(thread.comments[0].author), thread?.comments);
const fan = client();
await register(fan, { firstName: "Fan", lastName: `C${run}`, phone: bkPhone(9), email: `fan-${run}@slou.test` });
check("someone else reports it", (await fan("POST", `/community/comments/${cm.body.id}/report`, { reason: "spam" })).status === 200);
const reports = (await admin("GET", "/staff/community/reports")).body?.reports ?? [];
check("staff see the open report", reports.some((r) => r.commentId === cm.body.id), reports);
check("blocking hides her comments for whoever blocked", (await fan("POST", `/community/users/${thread.comments[0].userId}/block`)).status === 200 && (await fan("GET", `/community/posts/${post.body.id}`)).body?.comments.length === 0);
check("staff hide it and stop her from commenting", (await admin("POST", `/staff/community/comments/${cm.body.id}/resolve`, { hide: true, ban: true })).status === 200);
check("a hidden comment leaves the thread", (await bkAna("GET", `/community/posts/${post.body.id}`)).body?.comments.length === 0);
check("a banned client cannot comment", (await bkAna("POST", `/community/posts/${post.body.id}/comments`, { body: "hola" })).status === 403);
check("the report is closed", !((await admin("GET", "/staff/community/reports")).body?.reports ?? []).some((r) => r.commentId === cm.body.id));
// Photos in posts: staff upload, the post carries them, anyone with the link gets the bytes.
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(60).fill(7), 0xff, 0xd9]);
const upload = async (cl, bytes, type = "image/jpeg") => {
  const r = await fetch(`${BASE}/api/community/images?w=10&h=10`, { method: "POST", headers: { "content-type": type, origin: BASE, cookie: cl.cookie() }, body: bytes });
  return { status: r.status, body: await r.json().catch(() => null) };
};
check("clients cannot upload photos", (await upload(bkAna, jpeg)).status === 403);
check("a file that is not an image is refused", (await upload(admin, new TextEncoder().encode("<html>hola</html>"), "image/jpeg")).body?.error === "invalid_image");
const img1 = (await upload(admin, jpeg)).body?.id, img2 = (await upload(admin, jpeg)).body?.id;
check("staff upload photos", typeof img1 === "string" && typeof img2 === "string");
check("an unattached photo is not served", (await fetch(`${BASE}/api/community/images/${img1}`)).status === 404);
const photoPost = await admin("POST", "/community/posts", { body: "", imageIds: [img1, img2] });
check("a post can be only photos", photoPost.status === 200 && photoPost.body?.images === 2, photoPost.body);
const photoFeed = ((await bkAna("GET", "/community/posts")).body?.posts ?? []).find((p) => p.id === photoPost.body.id);
check("the feed lists the photos in order", JSON.stringify(photoFeed?.images) === JSON.stringify([img1, img2]), photoFeed);
const imgRes = await fetch(`${BASE}/api/community/images/${img1}`);
const imgBytes = new Uint8Array(await imgRes.arrayBuffer());
check("the photo comes back byte for byte, cacheable", imgRes.headers.get("content-type") === "image/jpeg" && /immutable/.test(imgRes.headers.get("cache-control") ?? "") && imgBytes.length === jpeg.length && imgBytes[0] === 0xff, imgRes.status);
check("a photo cannot be attached twice", (await admin("POST", "/community/posts", { body: "otra", imageIds: [img1] })).body?.images === 0);

check("a deleted post leaves the feed", (await admin("DELETE", `/community/posts/${post.body.id}`)).status === 200 && !((await bkAna("GET", "/community/posts")).body?.posts ?? []).some((p) => p.id === post.body.id));

// Her numbers on Inicio: classes, days, the week streak.
const st0 = (await bkAna("GET", "/me/stats")).body;
check("stats need a session", [401, 403].includes((await anon("GET", "/me/stats")).status));
check("her stats have this week's seven days and six months", st0?.week?.length === 7 && st0.months?.length === 6 && typeof st0.streakWeeks === "number", st0);
if (rmHour !== "00:00") {
  const rmRoster = (await staff("GET", `/staff/bookings/roster?date=${rmDate}&time=${rmHour}`)).body?.bookings ?? [];
  const mine = rmRoster.find((b) => b.userId === bkMe.id);
  if (mine) {
    await staff("POST", `/staff/bookings/${mine.id}/checkin`, {});
    const st1 = (await bkAna("GET", "/me/stats")).body;
    check("a class she came to counts, starts her streak and marks the day", st1?.total === st0.total + 1 && st1.streakWeeks >= 1 && st1.week.some((d) => d.date === rmDate && d.attended), st1);
    const rmWd = ((new Date(`${rmDate}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    check("her favorite weekday uses 1 = Monday … 7 = Sunday", st0.total > 0 || st1.favoriteWeekday === rmWd, st1.favoriteWeekday);
  }
}

check("reminder hours are a booking rule", (await admin("PUT", "/admin/booking-settings", { reminderHours: 3 })).body?.reminderHours === 3);
await admin("PUT", "/admin/booking-settings", { reminderHours: 2 });
await admin("PUT", "/admin/booking-settings", { clientBooking: false });

// ---------- Fitune bookings brought over before the switch ----------
const fb_day = fu_fd(-2);
await staff("POST", "/staff/classes/extra", { date: fb_day, time: "20:00", teacherId: bkTeacher.id });
const fb_a = `fb-a-${run}@slou.test`, fb_b = `fb-b-${run}@slou.test`;
await admin("POST", "/admin/fitune/import", { kind: "packs", rows: [{ email: fb_a, name: `Fitune A${run}`, membership: "8 Clases", purchasedOn: fu_fd(5), frequency: "1 mes" }], commit: true });
const fb_rows = [
  { email: fb_a, name: `Fitune A${run}`, classDate: fb_day, classTime: "20:00", className: "Pulse", status: "booked", payment: "8 Clases" },
  { email: fb_b, name: `Fitune B${run}`, classDate: fb_day, classTime: "20:00", className: "Pulse", status: "booked", payment: "Wellhub" },
  { email: fb_b, name: `Fitune B${run}`, classDate: fu_fd(2), classTime: "07:00", className: "Morning Pulse", status: "attended", payment: "Wellhub" },
];
const fb_prev = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: fb_rows, commit: false });
check("Fitune preview counts upcoming bookings apart from past classes", fb_prev.body?.bookings === 2 && fb_prev.body.visits === 1, fb_prev.body);
const fb_imp = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: fb_rows, commit: true });
check("upcoming Fitune bookings are copied as bookings", fb_imp.body?.bookings === 2, fb_imp.body);
const fb_roster = (await staff("GET", `/staff/bookings/roster?date=${fb_day}&time=20:00`)).body;
const fb_rA = fb_roster?.bookings?.find((b) => b.name === `Fitune A${run}`), fb_rB = fb_roster?.bookings?.find((b) => b.name === `Fitune B${run}`);
check("they show in the class with a bed, how they pay, and that they came from Fitune",
  fb_rA?.bed === 1 && fb_rA.via === "package" && fb_rA.packageName === "8 Clases" && fb_rA.source === "fitune" && fb_rB?.bed === 2 && fb_rB.via === "wellhub", fb_roster);
const fb_again = await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: fb_rows, commit: true });
check("importing again does not duplicate them", fb_again.body?.bookings === 0 && (await staff("GET", `/staff/bookings/roster?date=${fb_day}&time=20:00`)).body.bookings.length === 2, fb_again.body);
const fb_pkLeft = async () => (await staff("GET", `/staff/customers/${fb_rA.userId}/profile`)).body.packages.find((p) => p.name === "8 Clases");
check("the Fitune booking takes one class of her package", (await fb_pkLeft())?.used === 1, await fb_pkLeft());
await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [{ ...fb_rows[1], status: "cancelled" }], commit: true });
const fb_after = (await staff("GET", `/staff/bookings/roster?date=${fb_day}&time=20:00`)).body.bookings;
check("cancelled in Fitune frees the bed here", fb_after.length === 1 && fb_after[0].name === `Fitune A${run}`, fb_after);
// The class happened: Fitune reports it attended; it counts once, not as booking + visit.
await staff("POST", `/staff/bookings/${fb_rA.id}/checkin`, {});
await admin("POST", "/admin/fitune/import", { kind: "attendance", rows: [{ ...fb_rows[0], status: "attended" }], commit: true });
const fb_prof = (await staff("GET", `/staff/customers/${fb_rA.userId}/profile`)).body;
check("checked in here and reported by Fitune: one class used, one visit", fb_prof.packages.find((p) => p.name === "8 Clases")?.used === 1 && fb_prof.visits.filter((v) => v.date === fb_day).length === 1, fb_prof);


// ---------- Live bookings from Fitune (Chrome extension) ----------
const lv_post = (body, token = "dev-fitune-token") => fetch(`${BASE}/api/fitune/live`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "chrome-extension://slou", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const lv_day = fu_fd(-3);
await staff("POST", "/staff/classes/extra", { date: lv_day, time: "20:00", teacherId: bkTeacher.id });
const lv_rows = [
  { email: `lv-a-${run}@slou.test`, name: `Vivo A${run}`, classDate: lv_day, classTime: "20:00", className: "Pulse", status: "booked", payment: "fitpass" },
  { fituneUserId: 900000 + Number(phoneSeed.slice(-5)), name: "", classDate: lv_day, classTime: "20:00", className: "Pulse", status: "booked", payment: "wellhub" },
];
const lv_scanned = [`${lv_day} 20:00`];
check("the extension needs the token", (await lv_post({ rows: lv_rows, scanned: lv_scanned }, "wrong")).status === 401);
const lv_1 = await lv_post({ rows: lv_rows, scanned: lv_scanned });
const lv_roster = async () => (await staff("GET", `/staff/bookings/roster?date=${lv_day}&time=20:00`)).body?.bookings ?? [];
const lv_r1 = await lv_roster();
check("live Fitune bookings land in the class, someone without email as 'Persona Fitune'",
  lv_1.status === 200 && lv_r1.length === 2 && lv_r1.some((b) => b.name === `Vivo A${run}` && b.via === "fitpass") && lv_r1.some((b) => /Persona Fitune/.test(b.name) && b.via === "wellhub"), { lv_1: lv_1.body, lv_r1 });
const lv_2 = await lv_post({ rows: [lv_rows[0]], scanned: lv_scanned });
const lv_r2 = await lv_roster();
check("a booking gone from Fitune is cancelled here", lv_2.body?.cancelled === 1 && lv_r2.length === 1 && lv_r2[0].name === `Vivo A${run}`, { lv_2: lv_2.body, lv_r2 });
const lv_status = (await staff("GET", "/staff/fitune/live")).body;
check("reception sees when Fitune last synced", typeof lv_status?.at === "string" && lv_status.classes === 1, lv_status);
// ---------- Platform check ----------
check("reception cannot see the platform check", (await staff("GET", "/admin/finance/platforms")).status === 403);
const pl_month = fu_fd(2).slice(0, 7);
const pl = (await admin("GET", `/admin/finance/platforms?month=${pl_month}`)).body;
const pl_wh = pl?.platforms?.find((p) => p.key === "wellhub");
check("visits per platform with who took them", pl_wh?.visits >= 1 && pl_wh.people.some((x) => x.name === `Fitune B${run}`) && pl.platforms.some((p) => p.key === "fitpass"), pl);

// The platform's own check-ins win over Fitune's mark (0048).
const pc_day = fu_fd(2);
const pc_row = { email: `pc-a-${run}@slou.test`, name: `Vivo A${run}`, classDate: pc_day, classTime: "20:00", className: "Pulse", status: "no_show", payment: "fitpass" };
await lv_post({ rows: [pc_row], scanned: [] });
const pc_month = pc_day.slice(0, 7);
const pc_before = (await admin("GET", `/admin/finance/platforms?month=${pc_month}`)).body?.platforms?.find((p) => p.key === "fitpass")?.visits ?? 0;
check("reception cannot load platform check-ins", (await staff("POST", "/admin/finance/platform-checkins", { platform: "fitpass", from: pc_day, to: pc_day, text: "" })).status === 403);
const pc = await admin("POST", "/admin/finance/platform-checkins", { platform: "fitpass", from: pc_day, to: pc_day, text: `${pc_day} 20:00 Vivo A${run}\n${pc_day.split("-").reverse().join("/")} 08:00 p.m. Nadie Aqui${run}\nno es un check-in` });
check("a check-in is matched to that day's visit and turns it attended; one nobody booked stays loose",
  pc.status === 200 && pc.body.checkins === 2 && pc.body.matched === 1 && pc.body.changed === 1 && pc.body.unmatched.length === 1 && pc.body.unmatched[0].time === "20:00", pc.body);
await lv_post({ rows: [pc_row], scanned: [] });
const pc_pl = (await admin("GET", `/admin/finance/platforms?month=${pc_month}`)).body?.platforms?.find((p) => p.key === "fitpass");
check("Fitune cannot undo a validated check-in, and on that day the platform's count rules",
  pc_pl?.visits === pc_before - pc_pl.unconfirmed + 2 && pc_pl.checkins === 2 && pc_pl.people.some((x) => x.name === `Vivo A${run}`) && pc_pl.unmatched.length === 1, pc_pl);
const pc_again = await admin("POST", "/admin/finance/platform-checkins", { platform: "fitpass", from: pc_day, to: pc_day, text: `${pc_day} 20:00 Vivo A${run}` });
check("loading the same range again replaces it", pc_again.body?.checkins === 1 && pc_again.body.matched === 1 && pc_again.body.changed === 0, pc_again.body);
check("a platform without check-ins is refused", (await admin("POST", "/admin/finance/platform-checkins", { platform: "koltin", from: lv_day, to: lv_day, text: "" })).body?.error === "invalid_platform");

// The extension's nightly sync of each portal (same token as /fitune/live).
const ps_day = fu_fd(3), ps_month = ps_day.slice(0, 7);
const ps_post = (body, token) => fetch(`${BASE}/api/fitune/platform-checkins`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "chrome-extension://slou", Authorization: `Bearer ${token ?? "dev-fitune-token"}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const ps_two = [{ date: ps_day, name: null }, { date: ps_day, name: null }];
check("the nightly sync needs the extension's token", (await ps_post({ platform: "wellhub", from: ps_day, to: ps_day, rows: ps_two }, "wrong")).status === 401);
const ps1 = await ps_post({ platform: "wellhub", from: ps_day, to: ps_day, rows: ps_two });
const ps_sync = async () => (await admin("GET", `/admin/finance/platforms?month=${ps_month}`)).body;
const ps_a = await ps_sync();
check("the nightly sync loads the range and Finanzas shows when", ps1.status === 200 && ps1.body.checkins === 2
  && ps_a?.sync?.wellhub?.rows === 2 && ps_a.sync.wellhub.error === null && ps_a.sync.wellhub.okAt && ps_a.platforms.find((p) => p.key === "wellhub")?.checkins >= 2, { ps1: ps1.body, sync: ps_a?.sync });
const ps_empty = await ps_post({ platform: "wellhub", from: ps_day, to: ps_day, rows: [] });
const ps_b = await ps_sync();
check("an empty report does not erase what was loaded, and is shown as a failure", ps_empty.status === 409 && ps_b?.sync?.wellhub?.error === "empty_report"
  && ps_b.sync.wellhub.okAt === ps_a.sync.wellhub.okAt && ps_b.platforms.find((p) => p.key === "wellhub")?.checkins === ps_a.platforms.find((p) => p.key === "wellhub")?.checkins, { ps_empty: ps_empty.body, sync: ps_b?.sync });
const ps2 = await ps_post({ platform: "wellhub", from: ps_day, to: ps_day, rows: ps_two.slice(1) });
check("the next night replaces the range", ps2.status === 200 && ps2.body.checkins === 1 && (await ps_sync())?.sync?.wellhub?.rows === 1, ps2.body);
const ps_err = await ps_post({ platform: "totalpass", error: "not_logged_in" });
const ps_c = await ps_sync();
check("a portal that could not be read is recorded per platform", ps_err.status === 200 && ps_c?.sync?.totalpass?.error === "not_logged_in" && ps_c.sync.totalpass.okAt === null && ps_c.sync.wellhub.error === null, ps_c?.sync);
check("the nightly sync refuses a platform it does not know", (await ps_post({ platform: "koltin", from: ps_day, to: ps_day, rows: [] })).body?.error === "invalid_platform");

// ---------- Invoices (RESICO) ----------
check("reception cannot see invoices", (await staff("GET", "/admin/invoices")).status === 403);
const inv_month = fu_fd(0).slice(0, 7);
const iv = await admin("POST", "/admin/invoices", { issuedOn: fu_fd(0), period: inv_month, customer: `Plataforma ${run}`, rfc: "FIT150101AB1", kind: "moral", retainsVat: true, subtotalCents: 1_000_000, sourceId: "src-fitpass" });
const ivNoVat = await admin("POST", "/admin/invoices", { issuedOn: fu_fd(0), period: inv_month, customer: `Empresa ${run}`, rfc: "EMP150101AB1", kind: "moral", subtotalCents: 100_000 });
check("by default a company withholds only ISR, not VAT", ivNoVat.status === 200 && ivNoVat.body.vatRet === 0 && ivNoVat.body.isrRet === 1_250, ivNoVat.body);
if (ivNoVat.body?.id) await admin("POST", `/admin/invoices/${ivNoVat.body.id}/void`);
check("an invoice to a company: 16 % VAT, 1.25 % ISR and 10.6667 % VAT withheld", iv.status === 200 && iv.body.vat === 160_000 && iv.body.isrRet === 12_500 && iv.body.vatRet === 106_667 && iv.body.total === 1_040_833, iv.body);
const iv2 = await admin("POST", "/admin/invoices", { issuedOn: fu_fd(0), period: inv_month, customer: "Público en general", kind: "general", subtotalCents: 50_000 });
const iv3 = await admin("POST", "/admin/invoices", { issuedOn: fu_fd(0), period: inv_month, customer: "TOTAL PASS", rfc: "TPA1806208Q6", kind: "moral", retainsVat: false, subtotalCents: 1_273_578 });
check("TotalPass withholds only ISR, as on its CFDI folio 17 (total 14,614.30)", iv3.body?.total === 1_461_430 && iv3.body.vatRet === 0 && iv3.body.isrRet === 15_920, iv3.body);
const iv4 = await admin("POST", "/admin/invoices", { issuedOn: fu_fd(0), period: inv_month, customer: "FITPASS", rfc: "FIT151125976", kind: "moral", retainsVat: true, subtotalCents: 1_637_069 });
check("Fitpass matches its CFDI folio 10 to the cent (total 17,039.16)", iv4.body?.total === 1_703_916 && iv4.body.vatRet === 174_621 && iv4.body.isrRet === 20_463, iv4.body);
check("an invoice to the public withholds nothing", iv2.body?.total === 58_000 && iv2.body.isrRet === 0, iv2.body);
check("a bad RFC is refused", (await admin("POST", "/admin/invoices", { issuedOn: fu_fd(0), period: inv_month, customer: "X", rfc: "NOPE", kind: "moral", subtotalCents: 100 })).body?.error === "invalid_rfc");
await admin("PATCH", `/admin/invoices/${iv.body.id}`, { paidOn: fu_fd(0), uuid: "abc-123" });
await admin("POST", `/admin/invoices/${iv2.body.id}/void`);
const inv_list = (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.invoices;
check("the month lists them: paid with its folio, the cancelled one marked", inv_list.find((i) => i.id === iv.body.id)?.paidOn === fu_fd(0) && inv_list.find((i) => i.id === iv.body.id).uuid === "ABC-123" && inv_list.find((i) => i.id === iv2.body.id)?.voidedAt, inv_list);
// Facturas v2: customers with their SAT data, cash-basis taxes, collection into Ingresos.
const iv_next = (() => { const [y, m] = inv_month.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; })();
const iv_m0 = (await admin("GET", `/admin/invoices?month=${inv_month}`)).body;
const iv_kol = iv_m0.customers?.find((k) => k.id === "txc-koltin");
check("Koltin withholds ISR and VAT, with its SAT data", iv_kol?.kind === "moral" && iv_kol.retainsVat === 1 && iv_kol.rfc === "AGE180417PU1" && iv_kol.regime === "601" && iv_m0.issuer?.regime === "626", iv_m0.customers);
const iv5 = await admin("POST", "/admin/invoices", { customerId: "txc-koltin", issuedOn: fu_fd(0), period: inv_month, concept: "SLOU-Prueba", subtotalCents: 2_550_000 });
check("new invoices use the customer's configured withholdings", iv5.body?.total === 2_654_124 && iv5.body.isrRet === 31_875 && iv5.body.vatRet === 272_001, iv5.body);
await admin("PATCH", `/admin/invoices/${iv5.body.id}`, { uuid: "kol-uuid-1" });
check("a stamped invoice cannot change its amount", (await admin("PATCH", `/admin/invoices/${iv5.body.id}`, { subtotalCents: 100 })).body?.error === "already_stamped");
const iv_before = (await admin("GET", `/admin/invoices?month=${iv_next}`)).body.taxes;
await admin("PATCH", `/admin/invoices/${iv5.body.id}`, { paidOn: `${iv_next}-03`, createIncome: true });
const iv_m1 = (await admin("GET", `/admin/invoices?month=${iv_next}`)).body;
check("collected next month, it counts in next month's taxes (cash basis)", iv_m1.taxes.subtotal - iv_before.subtotal === 2_550_000 && iv_m1.taxes.isrRet - iv_before.isrRet === 31_875 && iv_m1.taxes.deadline === `${(() => { const [y, m] = iv_next.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; })()}-17`, iv_m1.taxes);
check("and shows in that month's list", iv_m1.invoices.some((i) => i.id === iv5.body.id && i.incomeEntryId), iv_m1.invoices.map((i) => i.id));
const iv_inc = (await admin("GET", `/admin/finance/income?month=${inv_month}`)).body.entries;
check("collecting it put the deposit in Ingresos, in the invoice's month", iv_inc.some((e) => e.sourceId === "src-koltin" && e.amountCents === 2_654_124 && e.receivedOn === `${iv_next}-03`), iv_inc);
const fin_in = (await admin("GET", `/admin/finance/income?month=${inv_month}`)).body;
const fin_st = Object.fromEntries((fin_in?.invoices ?? []).map((i) => [i.id, i.status]));
check("Ingresos: a collected invoice with no income adds to the month; a linked one counts once; a void one is gone", fin_st[iv.body.id] === "counted" && fin_st[iv5.body.id] === "linked" && !(iv2.body.id in fin_st)
  && fin_in.totals.income.invoices >= 1_040_833 && fin_in.billing.some((b) => b.platform === "Fitpass" && b.collectedCents >= 1_040_833), { fin_st, billing: fin_in?.billing, totals: fin_in?.totals });
const fin_fp = fin_in.totals.platforms.find((p) => p.sourceId === "src-fitpass");
check("a platform with something collected in the month carries no estimate", fin_fp?.basis === "collected" && fin_fp.estimateCents === 0 && fin_fp.collectedCents >= 1_040_833, fin_fp);
// A month with visits and nothing collected: Fitpass is estimated at visits x $80 with VAT, as its deposit.
const est_month = "2031-03";
await admin("POST", "/admin/finance/sources", { name: `Plataforma ${run}`, kind: "platform", visitRateCents: 11600 });
const est_src = (await admin("GET", `/admin/finance/income?month=${est_month}`)).body.totals.platforms.find((p) => p.name === `Plataforma ${run}`);
check("a platform with no visits and nothing collected adds nothing", est_src?.basis === "none" && est_src.estimateCents === 0, est_src);
await admin("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: [1, 2, 3].map((n) => ({ email: `est${n}-${run}@slou.test`, name: `Est${n} V${run}`, phone: "", classDate: `${est_month}-1${n}`, classTime: "08:00", className: "Pulse", status: "attended", payment: "fitpass" })) });
const est_in = (await admin("GET", `/admin/finance/income?month=${est_month}`)).body;
const est_fp = est_in.totals.platforms.find((p) => p.sourceId === "src-fitpass");
// 3 x $80 = $240 with VAT -> subtotal 206.90; deposit = 206.90 + 33.10 - 2.59 ISR - 22.07 VAT withheld = 215.34.
check("Fitpass with visits and nothing collected is estimated as its deposit (3 x $80 -> $215.34)", est_fp?.basis === "visits" && est_fp.visits === 3 && est_fp.estimateCents === 21534, est_fp);
// A platform that keeps a commission: its net per visit (0051) is the deposit; the gross stays rate x visits.
const net_set = await admin("PATCH", "/admin/finance/sources/src-fitpass", { visitNetCents: 7000 });
const est_net = (await admin("GET", `/admin/finance/income?month=${est_month}`)).body;
const est_fpn = est_net.totals.platforms.find((p) => p.sourceId === "src-fitpass");
check("a net rate per visit sets the estimate (3 x $70 = $210) and keeps the gross (3 x $80)", net_set.body?.ok && est_fpn?.basis === "visits" && est_fpn.estimateCents === 21000 && est_fpn.estimateGrossCents === 24000
  && est_net.sources.find((x) => x.id === "src-fitpass")?.visitNetCents === 7000, est_fpn);
const net_bad = await admin("PATCH", "/admin/finance/sources/src-fitpass", { visitNetCents: 9000 });
const net_404 = await admin("PATCH", "/admin/finance/sources/nope", { visitNetCents: 100 });
const net_clear = await admin("PATCH", "/admin/finance/sources/src-fitpass", { visitNetCents: null });
const est_fpc = (await admin("GET", `/admin/finance/income?month=${est_month}`)).body.totals.platforms.find((p) => p.sourceId === "src-fitpass");
check("a net above the gross rate and an unknown source are refused; clearing the net goes back to rate minus withholdings", net_bad.body?.error === "net_above_rate" && net_404.status === 404
  && net_clear.body?.ok && est_fpc?.estimateCents === 21534 && est_fpc.visitRateCents === 8000, { net_bad: net_bad.body, net_404: net_404.status, est_fpc });
// TotalPass pays at most 12 visits per person a month (0054): the estimate stops at 12,
// and staff sees who reached it (home alert, roster, profile) to offer a studio package.
const cap_month = "2031-05";
await admin("PATCH", "/admin/finance/sources/src-totalpass", { visitRateCents: 21105, visitNetCents: 18995 });
const capRows = (month, who, n, day = "01") => Array.from({ length: n }, (_, i) => ({ email: `${who}-${run}@slou.test`, name: `${who} T${run}`, phone: "", classDate: `${month}-${day}`, classTime: `${String(7 + i).padStart(2, "0")}:00`, className: "Pulse", status: "attended", payment: "totalpass" }));
await admin("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: [...capRows(cap_month, "Tope", 13), ...capRows(cap_month, "Poca", 1, "02")] });
const cap_tp = (await admin("GET", `/admin/finance/income?month=${cap_month}`)).body.totals.platforms.find((p) => p.sourceId === "src-totalpass");
check("TotalPass estimate counts each person up to 12 visits (13 + 1 -> 13 x $189.95)", cap_tp?.basis === "visits" && cap_tp.visits === 13 && cap_tp.estimateCents === 13 * 18995, cap_tp);
await admin("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: capRows(todayMonth, "Tope", 12) });
const cap_user = (await admin("GET", `/admin/finance/platforms?month=${todayMonth}`)).body?.platforms?.find((p) => p.key === "totalpass")?.people.find((x) => x.name === `Tope T${run}`);
const cap_prof = (await staff("GET", `/staff/customers/${cap_user?.id}/profile`)).body;
check("her profile says she used her 12 paid TotalPass visits this month", cap_prof?.platformCap?.length === 1 && cap_prof.platformCap[0].platform === "TotalPass" && cap_prof.platformCap[0].visits === 12 && cap_prof.platformCap[0].cap === 12, { user: cap_user, cap: cap_prof?.platformCap });
const cap_alert = ((await staff("GET", "/staff/home")).body?.alerts ?? []).find((a) => a.text.includes("tope de TotalPass"));
check("home tells staff who reached the TotalPass cap, to offer a studio package", cap_alert?.text.includes(`Tope T${run} (12)`) && cap_alert.text.includes("paquete del estudio"), cap_alert);
// A client Fitune brought with no phone is still a client: Clientas and the Front Desk
// search find her, and staff can add her phone.
const np_list = (await staff("GET", `/staff/customers?q=${encodeURIComponent(`Tope T${run}`)}`)).body?.customers ?? [];
const np_search = (await staff("GET", `/staff/search?q=${encodeURIComponent(`Tope T${run}`)}`)).body?.members ?? [];
const np_phone = `57${String(Date.now()).slice(-8)}`;
const np_edit = await staff("PATCH", `/staff/customers/${cap_user?.id}`, { firstName: "Tope", lastName: `T${run}`, phone: np_phone, email: `tope-${run}@slou.test`, marketingOptIn: false });
const np_after = (await staff("GET", `/staff/customers?q=${np_phone}`)).body?.customers ?? [];
check("a client with visits and no phone shows in Clientas and search, and her phone can be added", np_list.some((x) => x.id === cap_user?.id && x.phone === null)
  && np_search.some((x) => x.id === cap_user?.id) && np_edit.status === 200 && np_after.some((x) => x.id === cap_user?.id), { np_list, np_search, np_edit: np_edit.body });
check("staff accounts (no phone, no classes) are still not clients", !((await staff("GET", "/staff/customers?q=admin%40slou")).body?.customers ?? []).length && !((await staff("GET", "/staff/search?q=admin%40slou")).body?.members ?? []).length);
// Reports count her too, from the day she first came (her first class), not the day
// Fitune's import created her.
const sd_day = new Date(Date.now() - 6 * 3_600_000 - 20 * 86_400_000).toISOString().slice(0, 10);
const sd_week = (d) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const sd_before = (await admin("GET", "/admin/dashboard?days=30")).body;
await admin("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: [{ email: `stat-${run}@slou.test`, name: `Stat T${run}`, phone: "", classDate: sd_day, classTime: "08:00", className: "Pulse", status: "attended", payment: "wellhub" }] });
const sd_after = (await admin("GET", "/admin/dashboard?days=30")).body;
const sd_n = (d) => d?.signupsByWeek?.find((w) => w.week === sd_week(sd_day))?.n ?? 0;
check("Reports count a client with no phone, as new in the week of her first class", sd_after?.kpis?.customers === sd_before?.kpis?.customers + 1
  && sd_after.kpis.newCustomers === sd_before.kpis.newCustomers + 1 && sd_n(sd_after) === sd_n(sd_before) + 1, { before: sd_before?.kpis, after: sd_after?.kpis, week: sd_week(sd_day), b: sd_n(sd_before), a: sd_n(sd_after) });
// No rate again, so this month's visits add no estimate to the checks that follow.
await admin("PATCH", "/admin/finance/sources/src-totalpass", { visitRateCents: null, visitNetCents: null });
const est_sum = (await admin("GET", `/admin/finance/summary?month=${est_month}`)).body;
check("the estimate goes into the income statement, marked, and the trend", est_sum.income.estimated >= 21534 && est_sum.income.total === est_in.totals.income.total
  && est_sum.income.estimated_detail.some((r) => r.name === "Fitpass" && r.basis === "visits" && r.cents === 21534) && est_sum.trend.at(-1).result === est_sum.result, est_sum.income);
await admin("POST", "/admin/finance/income", { sourceId: "src-fitpass", period: est_month, amountCents: 20000 });
const est_fp2 = (await admin("GET", `/admin/finance/income?month=${est_month}`)).body.totals.platforms.find((p) => p.sourceId === "src-fitpass");
check("once the deposit is recorded, the estimate is gone (never counted twice)", est_fp2?.basis === "collected" && est_fp2.estimateCents === 0 && est_fp2.collectedCents === 20000, est_fp2);
// Fitune's own sales (web and front desk), synced by the extension into the month's income.
{
  const fs_month = "2032-04";
  const fs_post = (body, token) => fetch(`${BASE}/api/fitune/sales`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "chrome-extension://slou", Authorization: `Bearer ${token ?? "dev-fitune-token"}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const order = (id, paidAt, channel, status, amountCents, method = "card") => ({ id: `fs-${run}-${id}`, orderNumber: id, paidAt, channel, method, status, amountCents, product: "4 Clases", customer: `Clienta ${id}` });
  const rows = [
    order(1, "2032-04-02 18:00:00", "website", "paid", 28000),
    order(2, "2032-05-01 03:00:00", "website", "paid", 50000), // 21:00 on 30-apr at the studio
    order(3, "2032-04-10 17:00:00", "pos", "paid", 95000),
    order(4, "2032-04-11 17:00:00", "pos", "refunded", 30000),
    order(5, "2032-04-12 17:00:00", "pos", "paid", 0, "free_forgiven"),
  ];
  const fs_bad = await fs_post({ from: "2032-04-01", to: "2032-04-30", rows }, "wrong");
  const fs1 = await fs_post({ from: "2032-04-01", to: "2032-04-30", rows });
  const fs_in = (await admin("GET", `/admin/finance/income?month=${fs_month}`)).body;
  const fs_e = (id) => fs_in.entries.find((e) => e.id === `fitune-${id}-${fs_month}`);
  check("Fitune sales: a bad token is refused; paid orders become the month's web and front-desk income, by the studio's date, without refunds or courtesies",
    fs_bad.status === 401 && fs1.status === 200 && fs1.body.paid === 4 && fs_e("web")?.amountCents === 78000 && fs_e("pos")?.amountCents === 95000
    && fs_e("web").source === "Fitune" && /2 órdenes \(automático\)/.test(fs_e("web").note) && fs_e("web").receivedOn === "2032-04-30", { fs1: fs1.body, entries: fs_in.entries });
  const fs_sum = (await admin("GET", `/admin/finance/summary?month=${fs_month}`)).body;
  check("Fitune sales count once in Resumen, as Ingresos does", fs_sum.income.total === fs_in.totals.income.total && fs_in.totals.income.platforms >= 173000, { sum: fs_sum.income, inc: fs_in.totals.income });
  const fs_manual = await admin("POST", "/admin/finance/income", { sourceId: "src-fitune", period: fs_month, amountCents: 1000 });
  check("typing Fitune income for a month that comes from Fitune is refused (it would count twice)", fs_manual.status === 409 && fs_manual.body?.error === "fitune_automatic", fs_manual);
  // Order 3 refunded later, order 5 gone from Fitune: the front desk has nothing paid left.
  const fs2 = await fs_post({ from: "2032-04-01", to: "2032-04-30", rows: [rows[0], rows[1], { ...rows[2], status: "refunded" }, rows[3]] });
  const fs_in2 = (await admin("GET", `/admin/finance/income?month=${fs_month}`)).body;
  check("a resync updates the month: a refund removes it from income, an order gone from Fitune is dropped", fs2.status === 200
    && fs_in2.entries.find((e) => e.id === `fitune-web-${fs_month}`)?.amountCents === 78000 && !fs_in2.entries.some((e) => e.id === `fitune-pos-${fs_month}`), fs_in2.entries);
  const fs_empty = await fs_post({ from: "2032-04-01", to: "2032-04-30", rows: [] });
  const fs_in3 = (await admin("GET", `/admin/finance/income?month=${fs_month}`)).body;
  check("an empty answer (expired session) does not erase what was synced", fs_empty.status === 409 && fs_empty.body?.error === "empty_report"
    && fs_in3.entries.find((e) => e.id === `fitune-web-${fs_month}`)?.amountCents === 78000, fs_empty);
}
const fin_sum = (await admin("GET", `/admin/finance/summary?month=${inv_month}`)).body;
const fin_exp = (await admin("GET", `/admin/finance/expenses?month=${inv_month}`)).body;
check("Ingresos, Gastos, Resumen and its trend agree on the month's income and balance", fin_sum.income.total === fin_in.totals.income.total && fin_sum.income.invoices === fin_in.totals.income.invoices
  && fin_sum.result === fin_in.totals.result && fin_exp.totals.result === fin_sum.result && fin_sum.trend.at(-1).invoices === fin_sum.income.invoices
  && fin_sum.trend.at(-1).estimated === fin_sum.income.estimated && fin_sum.trend.at(-1).result === fin_sum.result && fin_sum.income.estimated === fin_in.totals.income.estimated, { sum: fin_sum.income, totals: fin_in.totals });
const iv_m0b = (await admin("GET", `/admin/invoices?month=${inv_month}`)).body;
check("a month's taxes only count what was collected in it", iv_m0b.taxes.subtotal === iv_m0.taxes.subtotal, { before: iv_m0.taxes, after: iv_m0b.taxes });
const iv_exp = await admin("POST", "/admin/finance/expenses", { category: "Insumos smoothies", concept: `Factura ${run}`, period: iv_next, spentOn: `${iv_next}-04`, amountCents: 116_000, paidFrom: "SLOU", vatCents: 16_000 });
const iv_m1b = (await admin("GET", `/admin/invoices?month=${iv_next}`)).body.taxes;
check("VAT on an invoiced expense is credited in the month it was paid", iv_exp.status === 200 && iv_m1b.vatCredit - iv_m1.taxes.vatCredit === 16_000, iv_m1b);
await admin("POST", `/admin/finance/expenses/${iv_exp.body.id}/vat`, { vatCents: null });
check("and can be taken back", (await admin("GET", `/admin/invoices?month=${iv_next}`)).body.taxes.vatCredit === iv_m1.taxes.vatCredit);
check("a customer with a bad RFC is refused", (await admin("POST", "/admin/invoices/customers", { name: "X", rfc: "NOPE", kind: "moral" })).body?.error === "invalid_rfc");
const iv_c = await admin("POST", "/admin/invoices/customers", { name: `Cliente ${run}`, rfc: "ABC010101AB1", kind: "moral", retainsVat: true, regime: "601", zip: "06700", cfdiUse: "G03" });
const iv6 = await admin("POST", "/admin/invoices", { customerId: iv_c.body.id, issuedOn: fu_fd(0), period: inv_month, subtotalCents: 100_000 });
check("a new customer that withholds VAT gets both withholdings", iv6.body?.vatRet === 10_667 && iv6.body.isrRet === 1_250, iv6.body);
const iv_cs = (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.customers;
const iv_calc = Object.fromEntries(iv_cs.map((x) => [x.id, x.calculator]));
check("each platform has its calculator", iv_calc["txc-koltin"] === "classes" && iv_calc["txc-fitpass"] === "visits" && iv_calc["txc-totalpass"] === "totalpass" && iv_calc["txc-wellhub"] === "pending" && iv_calc["txc-publico"] === null, iv_calc);
check("Koltin is invoiced PPD, the rest PUE", iv_cs.find((x) => x.id === "txc-koltin")?.paymentMethod === "PPD" && iv_cs.find((x) => x.id === "txc-fitpass")?.paymentMethod === "PUE", iv_cs.map((x) => [x.id, x.paymentMethod]));
const iv_fp = iv_cs.find((x) => x.id === "txc-fitpass");
check("Fitpass has the fiscal data of its CFDI", iv_fp?.regime === "601" && iv_fp.zip === "11000" && iv_fp.productKey === "91101504" && iv_fp.concept === "FITPASS" && iv_fp.sourceName === "Fitpass", iv_fp);
check("the month brings Koltin's class rate for its calculator", (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.classes.some((k) => k.sourceId === "src-koltin" && k.rateCents === 150_000 && Number.isInteger(k.classes)));
check("an unknown calculator is refused", (await admin("PATCH", `/admin/invoices/customers/${iv_c.body.id}`, { name: "X", kind: "moral", calculator: "nope" })).body?.error === "invalid_calculator");
check("a customer's calculator and payment method can be changed", (await admin("PATCH", `/admin/invoices/customers/${iv_c.body.id}`, { name: `Cliente ${run}`, rfc: "ABC010101AB1", kind: "moral", retainsVat: true, calculator: "visits", paymentMethod: "PPD" })).body?.ok === true
  && (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.customers.find((x) => x.id === iv_c.body.id)?.paymentMethod === "PPD");
// Fitpass: 243 visits x $80 with VAT = 19,440 -> the web splits it to a subtotal of 16,758.62; CFDI folio 18 (July 2026).
const iv_fit = await admin("POST", "/admin/invoices", { customerId: "txc-fitpass", issuedOn: fu_fd(0), period: inv_month, subtotalCents: 1_675_862 });
check("a Fitpass invoice from 243 visits matches its CFDI: 17,442.93", iv_fit.body?.vat === 268_138 && iv_fit.body.vatRet === 178_759 && iv_fit.body.isrRet === 20_948 && iv_fit.body.total === 1_744_293 && iv_fit.body.paymentMethod === "PUE", iv_fit.body);
check("a PUE invoice takes no CFDI de pago", (await admin("PATCH", `/admin/invoices/${iv_fit.body.id}`, { paymentUuid: "x" })).body?.error === "not_ppd");
if (iv_fit.body?.id) await admin("POST", `/admin/invoices/${iv_fit.body.id}/void`);
const iv_ppd = await admin("POST", "/admin/invoices", { customerId: "txc-koltin", issuedOn: fu_fd(0), period: inv_month, subtotalCents: 1_050_000 });
check("a Koltin invoice is PPD", iv_ppd.body?.paymentMethod === "PPD", iv_ppd.body);
await admin("PATCH", `/admin/invoices/${iv_ppd.body.id}`, { uuid: "ppd-uuid-1" });
await admin("PATCH", `/admin/invoices/${iv_ppd.body.id}`, { paidOn: fu_fd(0) });
check("a collected PPD invoice keeps the folio of its CFDI de pago", (await admin("PATCH", `/admin/invoices/${iv_ppd.body.id}`, { paymentUuid: "pago-uuid-1" })).body?.ok === true
  && (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.invoices.find((i) => i.id === iv_ppd.body.id)?.paymentUuid === "PAGO-UUID-1");
check("a stamped invoice cannot change its payment method", (await admin("PATCH", `/admin/invoices/${iv_ppd.body.id}`, { paymentMethod: "PUE" })).body?.error === "already_stamped");
if (iv_ppd.body?.id) await admin("POST", `/admin/invoices/${iv_ppd.body.id}/void`);
const kolPeriod = "2034-09";
const kolDate = "2034-10-07";
const kolMonth = kolDate.slice(0, 7);
const kol = await admin("POST", "/admin/invoices", { customerId: "txc-koltin", issuedOn: "2034-11-23", period: kolPeriod, subtotalCents: 1_500_000 });
const kolPath = `/admin/invoices/${kol.body.id}`;
check("Koltin rounds the SAT withholding of 1600.005 to 1600.01", kol.body.vat === 240_000 && kol.body.isrRet === 18_750 && kol.body.vatRet === 160_001 && kol.body.total === 1_561_249, kol.body);
check("a short deposit cannot be registered as full payment", (await admin("PATCH", kolPath, { paidOn: kolDate, receivedCents: 1_561_248, createIncome: true })).body?.error === "invoice_payment_short");
const kolReceipt = { paidOn: kolDate, receivedCents: 1_740_000, createIncome: true };
const kolRetries = await Promise.all([admin("PATCH", kolPath, kolReceipt), admin("PATCH", kolPath, kolReceipt)]);
check("concurrent receipt retries only register one deposit", kolRetries.filter((r) => r.body?.ok).length === 1, kolRetries);
const kolCollected = (await admin("GET", `/admin/invoices?month=${kolMonth}`)).body;
const kolRow = kolCollected.invoices.find((i) => i.id === kol.body.id);
const kolIncome = (await admin("GET", `/admin/finance/income?month=${kolPeriod}`)).body;
const kolPlatform = kolIncome.totals.platforms.find((r) => r.sourceId === "src-koltin");
check("bank income keeps the gross deposit and counts it once without inflating invoice gross", kolRow?.receivedCents === 1_740_000 && kolIncome.entries.filter((e) => e.sourceId === "src-koltin").length === 1
  && kolIncome.entries.some((e) => e.id === kolRow.incomeEntryId && e.amountCents === 1_740_000) && kolPlatform?.collectedCents === 1_740_000 && kolPlatform?.collectedGrossCents === 1_740_000, { kolRow, kolPlatform });
check("an excess leaves the invoice's withholdings pending in the receipt month", kolCollected.taxes.subtotal === 1_500_000 && kolCollected.taxes.vat === 240_000
  && kolCollected.taxes.isrRet === 0 && kolCollected.taxes.vatRet === 0 && kolCollected.taxes.pendingWithholdings === 1, kolCollected.taxes);
await admin("PATCH", kolPath, { confirmWithholdings: true });
const kolConfirmed = (await admin("GET", `/admin/invoices?month=${kolMonth}`)).body.taxes;
check("confirmed withholdings apply to the receipt month", kolConfirmed.isrRet === 18_750 && kolConfirmed.vatRet === 160_001 && kolConfirmed.pendingWithholdings === 0, kolConfirmed);
const kolCorrection = await admin("POST", "/admin/finance/correct", { table: "income", id: kolRow.incomeEntryId, date: kolDate, amountCents: 1_740_001 });
const kolRevised = (await admin("GET", `/admin/invoices?month=${kolMonth}`)).body;
check("correcting the bank deposit preserves its link and clears the withholding confirmation", kolCorrection.status === 200 && kolRevised.taxes.pendingWithholdings === 1
  && kolRevised.invoices.some((i) => i.id === kol.body.id && i.incomeEntryId === kolCorrection.body.id && i.receivedCents === 1_740_001), kolCorrection);
check("reception cannot edit fiscal customers", (await staff("POST", "/admin/invoices/customers", { name: "X", kind: "general" })).status === 403);
// TotalPass emails "Total visitas con comisión" ($9,307.30 with VAT) and splits it its own way:
// subtotal 8,023.53, VAT 1,283.77 (one cent over 16 %), ISR 100.29, deposit 9,207.01.
const iv_tp = await admin("POST", "/admin/invoices", { customerId: "txc-totalpass", issuedOn: fu_fd(0), period: inv_month, subtotalCents: 802_353, vatCents: 128_377 });
check("a TotalPass invoice keeps TotalPass's VAT and deposit", iv_tp.body?.vat === 128_377 && iv_tp.body.isrRet === 10_029 && iv_tp.body.total === 920_701, iv_tp.body);
check("a fixed VAT more than a cent off 16 % is refused", (await admin("POST", "/admin/invoices", { customerId: "txc-totalpass", issuedOn: fu_fd(0), period: inv_month, subtotalCents: 802_353, vatCents: 128_400 })).body?.error === "invalid_vat");
if (iv_tp.body?.id) {
  await admin("PATCH", `/admin/invoices/${iv_tp.body.id}`, { paidOn: fu_fd(0), createIncome: true });
  const tp_row = (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.invoices.find((i) => i.id === iv_tp.body.id);
  check("a TotalPass invoice lists with its fixed VAT", tp_row?.vatCents === 128_377 && !!tp_row.incomeEntryId, tp_row);
  check("a new subtotal drops the fixed VAT", (await admin("PATCH", `/admin/invoices/${iv_tp.body.id}`, { subtotalCents: 100_000 })).body?.ok === true
    && (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.invoices.find((i) => i.id === iv_tp.body.id)?.vatCents === null);
  await admin("POST", `/admin/invoices/${iv_tp.body.id}/void`);
  // Once the invoice is voided its income entry is open again: it holds TotalPass's exact deposit.
  const tp_inc = (await admin("GET", `/admin/invoices?month=${inv_month}`)).body.openIncome.find((e) => e.id === tp_row?.incomeEntryId);
  check("its collection went into Ingresos as TotalPass's exact deposit", tp_inc?.amountCents === 920_701, tp_inc);
  if (tp_inc) await admin("POST", `/admin/finance/income/${tp_inc.id}/void`);
}

// ---------- Public website ----------
const st_pk = await staff("POST", "/staff/catalog", { name: `Sitio ${run}`, category: "other", priceCents: 33500, package: { credits: 1, days: 30 } });
check("reception cannot edit the website text", (await staff("PATCH", `/staff/catalog/${st_pk.body.product.id}`, { siteSection: "more" })).status === 403);
check("a bad section is refused", (await admin("PATCH", `/staff/catalog/${st_pk.body.product.id}`, { siteSection: "vip" })).body?.error === "invalid_section");
const st_put = await admin("PATCH", `/staff/catalog/${st_pk.body.product.id}`, { siteSection: "more", description: "1 clase de 50 minutos.\nVigencia: 30 días" });
check("admin puts a package on the site", st_put.body?.product?.siteSection === "more" && /50 minutos/.test(st_put.body.product.description), st_put.body);
const st_site = await client()("GET", "/site");
const st_mine = st_site.body?.packages?.find((p) => p.id === st_pk.body.product.id);
check("the site lists it without a session, with Fitune's checkout until the app takes payments", st_site.status === 200 && st_mine?.priceCents === 33500 && st_mine.buyUrl.startsWith("https://") && !st_site.body.packages.some((p) => p.name === verde.name), st_site.body);
check("booking from the site goes to Fitune while client booking is closed", st_site.body?.booking?.inApp === false && /fitune/.test(st_site.body.booking.url));
const st_sch = await client()("GET", "/site/schedule");
check("the public schedule has the week's classes, no client-only ones and no names", st_sch.status === 200 && Array.isArray(st_sch.body.classes) && st_sch.body.classes.every((k) => typeof k.free === "number" && !("client" in k)), st_sch.body);

// ---------- profile menu ----------
check("staff can rename themselves", (await staff("PATCH", "/staff/me", { firstName: "Recepción", lastName: "Slou" })).status === 200);
check("without a staff session the profile edit is closed", [401, 403].includes((await anon("PATCH", "/staff/me", { firstName: "X" })).status));
check("a name is required", (await staff("PATCH", "/staff/me", { firstName: "" })).body?.error === "invalid_name");

// ---------- retention ----------
check("reception cannot see retention", (await staff("GET", "/admin/stats/retention")).status === 403);
const ret = await admin("GET", "/admin/stats/retention");
check("retention: 6 months, the current one marked partial, list of who stopped coming", ret.status === 200 && ret.body.months.length === 6 && ret.body.months[5].partial && ret.body.months.every((m) => m.active >= m.stayed && m.firstTime >= m.converted) && Array.isArray(ret.body.lost), ret.body);
// The First Time chart in Estadísticas → Clases: "FT" bought it and did not come back, "FTV" did.
const ret_ft = ret.body.months.reduce((a, m) => ({ ft: a.ft + m.firstTime, conv: a.conv + m.converted }), { ft: 0, conv: 0 });
check("First Time chart: counts who bought again and who did not", ret_ft.ft > ret_ft.conv && ret_ft.conv >= 1, ret_ft);

// ---------- Entrar: codes, tickets, Face ID ----------
const lg = (await anon("GET", "/config")).body?.login;
check("config lists the sign-in doors (dev: email and phone codes on)", lg?.email === true && lg.phone === "dev" && lg.apple === false, lg);
const newEmail = `nueva-${run}@slou.test`;
const lgPhone = `57${phoneSeed}7`;
const nueva = client();
const sent = await nueva("POST", "/auth/code/send", { channel: "email", to: newEmail });
check("an email code is sent (dev returns it)", sent.status === 200 && /^\d{6}$/.test(sent.body?.devCode), sent.body);
const sentUnknown = await client()("POST", "/auth/code/send", { channel: "email", to: `nadie-${run}@slou.test` });
check("the answer never says whether the account exists", sentUnknown.status === 200 && Object.keys(sentUnknown.body).sort().join() === Object.keys(sent.body).sort().join(), sentUnknown.body);
const wrongCode = sent.body.devCode === "000000" ? "111111" : "000000";
check("a wrong code is refused", (await nueva("POST", "/auth/code/verify", { channel: "email", to: newEmail, code: wrongCode })).body?.error === "invalid_code");
const proven = await nueva("POST", "/auth/code/verify", { channel: "email", to: newEmail, code: sent.body.devCode });
check("a new email gets a ticket to complete her profile, email shown as proven", proven.body?.needsProfile === true && proven.body.ticket && proven.body.profile?.emailVerified === true && proven.body.profile.email === newEmail, proven.body);
check("the same code works only once", (await client()("POST", "/auth/code/verify", { channel: "email", to: newEmail, code: sent.body.devCode })).body?.error === "code_expired");
check("no session before the profile is complete", (await nueva("GET", "/me")).status === 401);
const ticket = proven.body.ticket;
check("profile needs the privacy notice", (await nueva("POST", "/auth/complete", { ticket, firstName: "Nueva", lastName: "Clienta", phone: lgPhone })).body?.error === "privacy_required");
check("a phone that is someone else's card is refused", (await nueva("POST", "/auth/complete", { ticket, firstName: "Nueva", lastName: "Clienta", phone: phone(1), privacyAccepted: true })).body?.error === "phone_taken");
const done = await nueva("POST", "/auth/complete", { ticket, firstName: "Nueva", lastName: "Clienta", phone: lgPhone, privacyAccepted: true });
check("completing the profile opens her account (the ticket survived the rejected tries)", done.status === 200 && done.body?.user?.role === "customer" && (await nueva("GET", "/me")).status === 200, done.body);
check("a ticket is used once", (await client()("POST", "/auth/complete", { ticket, firstName: "X", lastName: "Y", phone: `57${phoneSeed}8`, privacyAccepted: true })).body?.error === "ticket_expired");
const lgAgain = client();
const sent2 = await lgAgain("POST", "/auth/code/send", { channel: "email", to: newEmail });
const lgBack = await lgAgain("POST", "/auth/code/verify", { channel: "email", to: newEmail, code: sent2.body?.devCode });
check("next time the email code goes straight into the same account", lgBack.body?.user?.id === done.body.user.id && !lgBack.body.needsProfile, lgBack.body);
const byPhone = client();
const sentP = await byPhone("POST", "/auth/code/send", { channel: "phone", to: lgPhone });
const inP = await byPhone("POST", "/auth/code/verify", { channel: "phone", to: lgPhone, code: sentP.body?.devCode });
check("the phone code opens the same account (one person, one account)", inP.body?.user?.id === done.body.user.id, inP.body);
check("a bad phone is refused before sending", (await anon("POST", "/auth/code/send", { channel: "phone", to: "123" })).body?.error === "invalid_phone");
// Five tries per code, then even the right one is refused.
const brute = client();
const sentB = await brute("POST", "/auth/code/send", { channel: "email", to: `fuerza-${run}@slou.test` });
const wrongB = sentB.body.devCode === "000000" ? "111111" : "000000";
for (let i = 0; i < 5; i++) await brute("POST", "/auth/code/verify", { channel: "email", to: `fuerza-${run}@slou.test`, code: wrongB });
check("five wrong tries lock the code", (await brute("POST", "/auth/code/verify", { channel: "email", to: `fuerza-${run}@slou.test`, code: sentB.body.devCode })).body?.error === "too_many_attempts");
await brute("POST", "/auth/code/send", { channel: "email", to: `fuerza-${run}@slou.test` });
await brute("POST", "/auth/code/send", { channel: "email", to: `fuerza-${run}@slou.test` });
check("sends per address are limited", (await brute("POST", "/auth/code/send", { channel: "email", to: `fuerza-${run}@slou.test` })).status === 429);
// Staff: the email code proves the address, the role comes from the staff list.
const staffByCode = client();
const sentS = await staffByCode("POST", "/auth/code/send", { channel: "email", to: staffEmail });
const inS = await staffByCode("POST", "/auth/code/verify", { channel: "email", to: staffEmail, code: sentS.body?.devCode });
check("reception enters with an email code, to her staff account (not her card)", inS.body?.user?.role === "staff" && inS.body.user.id === staffRes.body.user.id, { got: inS.body, staff: staffRes.body?.user?.id });
const adminByCode = client();
const sentA = await adminByCode("POST", "/auth/code/send", { channel: "email", to: "admin@slou.test" });
check("ADMIN_EMAILS by email code is admin", (await adminByCode("POST", "/auth/code/verify", { channel: "email", to: "admin@slou.test", code: sentA.body?.devCode })).body?.user?.role === "admin");
check("Apple is off until APPLE_CLIENT_IDS is set", (await anon("POST", "/auth/apple", { identityToken: "x" })).status === 503);
// Face ID: a device token opens a session; signing out on that device drops it.
const deviceId = `dev-${run}-phone`;
const dev = await nueva("POST", "/auth/device/register", { deviceId, name: "iPhone" });
check("a device token is issued for 90 days", typeof dev.body?.token === "string" && dev.body.expiresInDays === 90, dev.body);
check("device registration needs a session", (await anon("POST", "/auth/device/register", { deviceId })).status === 401);
const faceId = client();
const fid = await faceId("POST", "/auth/device", { token: dev.body.token });
check("the device token opens her account", fid.body?.user?.id === done.body.user.id && (await faceId("GET", "/me")).status === 200, fid.body);
const dev2 = await nueva("POST", "/auth/device/register", { deviceId, name: "iPhone" });
check("one token per device: a new one replaces the old", (await client()("POST", "/auth/device", { token: dev.body.token })).status === 401 && dev2.body?.token);
const rot = await client()("POST", "/auth/device", { token: dev2.body.token, rotate: true });
check("opt-in device token rotation invalidates the old token and returns a new one", rot.status === 200 && typeof rot.body?.token === "string" && rot.body.token !== dev2.body.token && (await client()("POST", "/auth/device", { token: dev2.body.token })).status === 401, rot.body);
const dev3 = await faceId("POST", "/auth/device/register", { deviceId: `${deviceId}-2` });
await faceId("POST", "/auth/device/forget", { deviceId: `${deviceId}-2` });
check("switching Face ID off forgets that device", (await client()("POST", "/auth/device", { token: dev3.body?.token })).status === 401);
await faceId("POST", "/auth/logout", { deviceId });
check("signing out on the device revokes its token", (await client()("POST", "/auth/device", { token: rot.body.token })).status === 401);

// ---------- online purchases (Stripe Checkout against a local fake API) ----------
// .dev.vars points STRIPE_API_BASE here and signs webhooks with WHSEC (see .dev.vars.example).
const STRIPE_PORT = 12111, WHSEC = "whsec_local_smoke";
const stripeCalls = [];
let stripeN = 0;
const stripeMock = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const form = Object.fromEntries(new URLSearchParams(raw));
    stripeCalls.push({ method: req.method, url: req.url, form, auth: req.headers.authorization, idem: req.headers["idempotency-key"] });
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.method === "POST" && req.url === "/v1/checkout/sessions") {
      const sid = `cs_test_${run}_${++stripeN}`;
      return send(200, { id: sid, url: `https://checkout.stripe.test/${sid}` });
    }
    if (req.method === "POST" && /^\/v1\/checkout\/sessions\/[^/]+\/expire$/.test(req.url)) return send(200, { status: "expired" });
    if (req.method === "GET" && req.url.startsWith("/v1/payment_intents/")) {
      return send(200, { latest_charge: { balance_transaction: { fee: 6612, fee_details: [{ type: "stripe_fee", amount: 5700 }, { type: "tax", amount: 912 }] } } });
    }
    if (req.method === "POST" && req.url === "/v1/refunds") return send(200, { id: `re_${run}_${stripeN}`, status: "succeeded" });
    send(404, { error: { message: "not mocked" } });
  });
});
await new Promise((r) => stripeMock.listen(STRIPE_PORT, "127.0.0.1", r));
const stSign = (payload, t = Math.floor(Date.now() / 1000), secret = WHSEC) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
const stHook = (event, sig) => anon("POST", "/stripe/webhook", event, { "Stripe-Signature": sig ?? stSign(JSON.stringify(event)) });
const stSession = (sid, amount, extra = {}) => ({ id: `evt_${sid}_${Math.random()}`, type: "checkout.session.completed", data: { object: { id: sid, object: "checkout.session", amount_total: amount, payment_status: "paid", payment_intent: `pi_${sid}`, ...extra } } });
const lastSession = () => stripeCalls.filter((x) => x.url === "/v1/checkout/sessions").at(-1);
const sidOf = (url) => url?.split("/").pop();

check("stripe: config says online sales are on", (await anon("GET", "/config")).body?.onlineSales === true);
const stPack = (await admin("POST", "/staff/catalog", { name: `En línea 5 ${run}`, category: "other", priceCents: 150000, package: { credits: 5, days: 30 } })).body?.product;
const stFt = (await admin("POST", "/staff/catalog", { name: `SLOU First Time ${run}`, category: "other", priceCents: 25000, package: { credits: 2, days: 14 } })).body?.product;
const stBuyer = client();
const stReg = await register(stBuyer, { firstName: "Compra", lastName: `S${run}`, phone: `57${phoneSeed}1`, email: `compra-${run}@slou.test` });
const stMe = stReg.body?.user;
check("stripe: nothing is sold online until the admin marks it", !(await stBuyer("GET", "/me/packages/for-sale")).body?.packages?.some((p) => p.id === stPack.id));
check("stripe: reception cannot mark a package for sale online", (await staff("PATCH", `/staff/catalog/${stPack.id}`, { sellOnline: true })).status === 403);
check("stripe: only packages can be sold online", (await admin("PATCH", `/staff/catalog/${verde.id}`, { sellOnline: true })).body?.error === "online_needs_package");
const stMark = await admin("PATCH", `/staff/catalog/${stPack.id}`, { sellOnline: true, siteSection: "more" });
await admin("PATCH", `/staff/catalog/${stFt.id}`, { sellOnline: true });
check("stripe: the admin marks a package \"Se vende en línea\"", stMark.body?.product?.sellOnline === true, stMark.body);
await admin("PATCH", `/admin/packages/rules/${stFt.id}`, { rules: { firstPurchaseOnly: true } });
const stFor = await stBuyer("GET", "/me/packages/for-sale");
check("stripe: she sees both packages for sale, with their terms", stFor.body?.enabled === true && stFor.body.packages.some((p) => p.id === stPack.id && p.priceCents === 150000 && p.credits === 5 && p.days === 30) && stFor.body.packages.some((p) => p.id === stFt.id && p.firstTime), stFor.body);
check("stripe: the website pays it here instead of Fitune", (await anon("GET", "/site")).body?.packages?.find((p) => p.id === stPack.id)?.checkout === true);
check("stripe: checkout needs a session", (await anon("POST", "/me/checkout", { productId: stPack.id })).status === 401);
check("stripe: a package not sold online cannot be bought", (await stBuyer("POST", "/me/checkout", { productId: pk.body.product.id })).body?.error === "product_not_for_sale");

const stCo = await stBuyer("POST", "/me/checkout", { productId: stPack.id, priceCents: 100 });
const stCall = lastSession();
check("stripe: checkout opens a session priced from D1, not from the client", stCo.status === 200 && stCo.body.url?.startsWith("https://checkout.stripe.test/") && stCall?.form["line_items[0][price_data][unit_amount]"] === "150000" && stCall.form["line_items[0][price_data][currency]"] === "mxn" && stCall.form["metadata[userId]"] === stMe.id && stCall.auth === "Bearer sk_test_local", [stCo.body, stCall?.form]);
check("stripe: it comes back to her account", stCall?.form.success_url?.endsWith("/cuenta?compra=ok") && stCall.form.cancel_url?.endsWith("/cuenta?compra=cancelada") && stCall.form.customer_email === `compra-${run}@slou.test`, stCall?.form);
const stCoApp = await stBuyer("POST", "/me/checkout", { productId: stPack.id, from: "app" });
check("stripe: from the app it comes back to /compra", stCoApp.status === 200 && lastSession()?.form.success_url?.endsWith("/compra?compra=ok"), lastSession()?.form);
const stSid = sidOf(stCo.body?.url);

const stEvent = stSession(stSid, 150000);
check("stripe: a webhook without a valid signature is refused", (await stHook(stEvent, stSign(JSON.stringify(stEvent), undefined, "whsec_wrong"))).status === 400 && (await stHook(stEvent, "t=1,v1=00")).status === 400);
check("stripe: an old signature is refused (replay)", (await stHook(stEvent, stSign(JSON.stringify(stEvent), Math.floor(Date.now() / 1000) - 3600))).status === 400);
check("stripe: nothing was recorded by the refused webhooks", !(await stBuyer("GET", "/me/schedule")).body?.packages?.length);
const stBefore = (await staff("GET", "/staff/sales")).body?.totals;
const stPaid = await stHook(stEvent);
const stSched = await stBuyer("GET", "/me/schedule");
const stMine = stSched.body?.packages?.find((p) => p.name === `En línea 5 ${run}`);
check("stripe: the signed webhook lands her package (5 classes)", stPaid.status === 200 && stMine?.credits === 5 && stMine.left === 5, [stPaid.body, stSched.body?.packages]);
const stDay = (await staff("GET", "/staff/sales")).body;
const stSale = stDay?.sales?.find((x) => x.id === stSid);
check("stripe: the sale is \"En línea\", outside the cash close", stSale?.paymentMethod === "stripe" && stSale.staffName === "En línea" && stSale.customerId === stMe.id && stSale.totalCents === 150000 && stDay.totals.onlineCents === (stBefore?.onlineCents ?? 0) + 150000 && stDay.totals.totalCents === stBefore?.totalCents && stDay.totals.cashCents === stBefore?.cashCents, [stSale, stDay?.totals, stBefore]);
const stAgain = await stHook({ ...stEvent, id: `${stEvent.id}-retry` });
const stSched2 = await stBuyer("GET", "/me/schedule");
check("stripe: the same session delivered twice records nothing more", stAgain.status === 200 && stSched2.body?.packages?.filter((p) => p.name === `En línea 5 ${run}`).length === 1 && (await staff("GET", "/staff/sales")).body?.sales?.filter((x) => x.id === stSid).length === 1);
const stFees = (await admin("GET", "/admin/finance/expenses")).body?.entries?.filter((e) => e.note === stSid);
check("stripe: Stripe's fee is an expense \"Comisiones Stripe\", once, with its VAT", stFees?.length === 1 && stFees[0].category === "Comisiones Stripe" && stFees[0].amountCents === 6612 && stFees[0].vatCents === 912 && stFees[0].paidFrom === "Stripe", stFees);
check("stripe: the fee lands in the catalogs (category and account ids set by the trigger)", !!stFees?.[0]?.categoryId && !!stFees[0].accountId && (await admin("GET", "/admin/finance/catalogs")).body?.accounts?.some((a) => a.name === "Stripe"), stFees);
const stHome = await staff("GET", "/staff/home");
check("stripe: Inicio tells reception about today's online purchases", stHome.body?.alerts?.some((a) => /compras? en línea hoy/.test(a.text)), stHome.body?.alerts);

// First Time: once per person.
const stFt1 = await stBuyer("POST", "/me/checkout", { productId: stFt.id });
const stFt2 = await stBuyer("POST", "/me/checkout", { productId: stFt.id });
check("stripe: a second First Time checkout closes the first one", stFt1.status === 200 && stFt2.status === 200 && stripeCalls.some((x) => x.url === `/v1/checkout/sessions/${sidOf(stFt1.body.url)}/expire`), stripeCalls.slice(-3));
await stHook(stSession(sidOf(stFt2.body.url), 25000));
check("stripe: First Time is sold once per person", (await stBuyer("POST", "/me/checkout", { productId: stFt.id })).body?.error === "first_time_used");
check("stripe: and leaves her list once she has it", !(await stBuyer("GET", "/me/packages/for-sale")).body?.packages?.some((p) => p.id === stFt.id));
const stOther = client();
await register(stOther, { firstName: "Otra", lastName: `S${run}`, phone: `57${phoneSeed}2`, email: `otra-${run}@slou.test` });
check("stripe: another client can still buy her First Time", (await stOther("POST", "/me/checkout", { productId: stFt.id })).status === 200);

// Corrections go through Stripe.
check("stripe: reception cannot void an online sale (it is refunded)", (await staff("POST", `/staff/sales/${stSid}/void`, { reason: "x" })).body?.error === "online_sale_refund");
check("stripe: its payment method cannot be edited", (await admin("PATCH", `/admin/sales/${stSid}`, { paymentMethod: "cash" })).body?.error === "online_sale_payment");
check("stripe: reception cannot refund", (await staff("POST", `/admin/sales/${stSid}/refund`, { reason: "x" })).status === 403);
check("stripe: a refund needs a reason", (await admin("POST", `/admin/sales/${stSid}/refund`, {})).body?.error === "note_required");
const stRef = await admin("POST", `/admin/sales/${stSid}/refund`, { reason: "Se mudó" });
const stRefCall = stripeCalls.filter((x) => x.url === "/v1/refunds").at(-1);
check("stripe: refund an unused package: money back, sale voided, package gone", stRef.status === 200 && stRef.body.packageKept === false && stRefCall?.form.payment_intent === `pi_${stSid}` && stRefCall.idem === `refund-${stSid}` && (await staff("GET", "/staff/sales")).body?.sales?.find((x) => x.id === stSid)?.voidedAt && !(await stBuyer("GET", "/me/schedule")).body?.packages?.some((p) => p.name === `En línea 5 ${run}`), [stRef.body, stRefCall]);
check("stripe: it cannot be refunded twice", (await admin("POST", `/admin/sales/${stSid}/refund`, { reason: "otra vez" })).body?.error === "already_voided");
check("stripe: Stripe's own charge.refunded afterwards changes nothing", (await stHook({ id: `evt_r_${run}`, type: "charge.refunded", data: { object: { payment_intent: `pi_${stSid}`, amount: 150000, amount_refunded: 150000 } } })).status === 200);

// A package she already used: the refund asks first, then closes it.
const stUser3 = client();
await register(stUser3, { firstName: "Usada", lastName: `S${run}`, phone: `57${phoneSeed}3`, email: `usada-${run}@slou.test` });
const stCoU = await stUser3("POST", "/me/checkout", { productId: stPack.id });
const stSidU = sidOf(stCoU.body?.url);
await stHook(stSession(stSidU, 150000));
await staff("POST", "/staff/classes/extra", { date: tomorrow, time: "20:00", teacherId: bkTeacher.id });
await stUser3("POST", "/me/waiver", { accept: true, notes: "" });
const stWasOpen = (await admin("GET", "/admin/booking-settings")).body?.clientBooking;
await admin("PUT", "/admin/booking-settings", { clientBooking: true });
const stBook = await stUser3("POST", "/me/bookings", { date: tomorrow, time: "20:00" });
await admin("PUT", "/admin/booking-settings", { clientBooking: !!stWasOpen });
check("stripe: she books a class with the package she bought online", stBook.status === 200, stBook.body);
check("stripe: refunding a used package asks first", (await admin("POST", `/admin/sales/${stSidU}/refund`, { reason: "Cambio de planes" })).body?.error === "package_already_used");
const stRefU = await admin("POST", `/admin/sales/${stSidU}/refund`, { reason: "Cambio de planes", confirmUsed: true });
const stLeft = (await stUser3("GET", "/me/schedule")).body?.packages?.find((p) => p.name === `En línea 5 ${run}`);
check("stripe: confirmed, the package closes with no classes left", stRefU.body?.packageKept === true && (!stLeft || stLeft.left === 0), [stRefU.body, stLeft]);

// A full refund made in Stripe's dashboard voids the sale here too.
const stCoD = await stBuyer("POST", "/me/checkout", { productId: stPack.id });
const stSidD = sidOf(stCoD.body?.url);
await stHook(stSession(stSidD, 150000));
await stHook({ id: `evt_d_${run}`, type: "charge.refunded", data: { object: { payment_intent: `pi_${stSidD}`, amount: 150000, amount_refunded: 150000 } } });
check("stripe: a refund from Stripe's dashboard voids the sale", (await staff("GET", "/staff/sales")).body?.sales?.find((x) => x.id === stSidD)?.voidReason === "Reembolso hecho en Stripe");

// OXXO / SPEI: the package lands when the money does.
const stCoO = await stOther("POST", "/me/checkout", { productId: stPack.id });
const stSidO = sidOf(stCoO.body?.url);
await stHook(stSession(stSidO, 150000, { payment_status: "unpaid" }));
check("stripe: an OXXO voucher gives no package yet", !(await stOther("GET", "/me/schedule")).body?.packages?.some((p) => p.name === `En línea 5 ${run}`));
check("stripe: Inicio shows the payment on its way", (await staff("GET", "/staff/home")).body?.alerts?.some((a) => /esperan? confirmación de OXXO/.test(a.text)));
await stHook({ id: `evt_o_${run}`, type: "checkout.session.async_payment_succeeded", data: { object: { id: stSidO, amount_total: 150000, payment_status: "paid", payment_intent: `pi_${stSidO}` } } });
check("stripe: when OXXO confirms, the package lands", (await stOther("GET", "/me/schedule")).body?.packages?.some((p) => p.name === `En línea 5 ${run}`));
stripeMock.close();

const evil = await staff("POST", "/staff/sales", { saleId: id(), items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" }, { Origin: "https://evil.example" });
check("cross-origin POST blocked", evil.status === 403 && evil.body?.error === "bad_origin", evil);

await admin("DELETE", `/admin/staff/${encodeURIComponent(staffEmail)}`);
const revoked = await sell(staff, { items: [{ productId: verde.id, qty: 1 }], paymentMethod: "cash" });
check("removed staff loses access immediately", revoked.status === 403, revoked);

const del = await newPhone("DELETE", "/me");
check("deleted account: session and customer lookup unavailable", del.status === 200 && (await newPhone("GET", "/me")).status === 401 && (await admin("GET", `/staff/member/${anaUser.publicId}`)).status === 404);
check("anonymous gets 401", (await client()("GET", "/me")).status === 401);


// ---------- Finanzas end to end: every view adds up to the records, and follows a correction ----------
{
  const M = "2031-03";
  const plat = (await admin("POST", "/admin/finance/sources", { name: `E2E Plat ${run}`, kind: "platform" })).body?.id;
  const other = (await admin("POST", "/admin/finance/sources", { name: `E2E Otro ${run}`, kind: "other" })).body?.id;
  const inc1 = (await admin("POST", "/admin/finance/income", { sourceId: plat, period: M, receivedOn: `${M}-05`, amountCents: 1234567 })).body?.id;
  await admin("POST", "/admin/finance/income", { sourceId: other, period: M, receivedOn: `${M}-06`, amountCents: 50000 });
  const exp1 = (await admin("POST", "/admin/finance/expenses", { concept: `E2E gasto ${run}`, category: "Decoración", period: M, spentOn: `${M}-07`, amountCents: 250000, paidFrom: "SLOU" })).body?.id;
  const pay1 = (await admin("POST", "/admin/finance/payments", { teacherId: meli, date: `${M}-10`, amountCents: 70000, method: "transfer", paidFrom: "SLOU" })).body?.id;
  check("e2e: month seeded (income, expense, payment)", !!(plat && other && inc1 && exp1 && pay1), { plat, other, inc1, exp1, pay1 });

  const views = async () => {
    const sum = (await admin("GET", `/admin/finance/summary?month=${M}`)).body;
    const inc = (await admin("GET", `/admin/finance/income?month=${M}`)).body;
    return { sum, sh: sum?.sheet, inc };
  };
  const consistent = (v) => {
    const sh = v.sh;
    const payroll = sh.payroll.reduce((n, w) => n + w.cents, 0), fixed = sh.fixed.reduce((n, r) => n + r.cents, 0), general = sh.general.reduce((n, r) => n + r.cents, 0);
    return sh.incomeNet === v.sum.income.total && v.inc.totals.income.total === v.sum.income.total
      && sh.platformsNet + sh.salesNetCents + sh.otherIncomeCents === sh.incomeNet
      && sh.expensesCents === v.sum.expenses.total && payroll === sh.payrollCents && fixed === sh.fixedCents && general === sh.generalCents
      && sh.payrollCents + sh.fixedCents + sh.generalCents === sh.expensesCents
      && sh.balanceNet === sh.incomeNet - sh.expensesCents && sh.balanceNet === v.sum.result;
  };
  const line = (v) => v.sh.platforms.find((p) => p.name === `E2E Plat ${run}`);
  const v1 = await views();
  check("e2e: summary, sheet and income views add up to each other", consistent(v1), { income: v1.sum?.income, expenses: v1.sum?.expenses, result: v1.sum?.result });
  check("e2e: the platform line is exactly what was recorded", line(v1)?.netCents === 1234567, line(v1));
  const dPlat = (await admin("GET", `/admin/finance/detail?month=${M}&kind=platform&key=${encodeURIComponent(`E2E Plat ${run}`)}`)).body;
  const dPay = (await admin("GET", `/admin/finance/detail?month=${M}&kind=payroll&key=${encodeURIComponent(`${v1.sh.payroll[0]?.teachers.find((t) => t.cents === 70000)?.name}|${v1.sh.payroll[0]?.weekStart}`)}`)).body;
  const dExp = (await admin("GET", `/admin/finance/detail?month=${M}&kind=general&key=${exp1}`)).body;
  check("e2e: each line's sheet lists the records that make it up", dPlat?.totalCents === 1234567 && dPlat.records[0]?.id === inc1 && dPay?.records.some((r) => r.id === pay1) && dExp?.totalCents === 250000, { dPlat, dPay, dExp });

  const fix = await admin("POST", "/admin/finance/correct", { table: "income", id: inc1, amountCents: 1000000, date: `${M}-05`, note: "Monto del estado de cuenta" });
  const fixExp = await admin("POST", "/admin/finance/correct", { table: "expenses", id: exp1, amountCents: 200000, concept: `E2E gasto corregido ${run}`, date: `${M}-07` });
  const v2 = await views();
  check("e2e: a correction updates every view at once", fix.status === 200 && fixExp.status === 200 && consistent(v2)
    && v2.sum.income.total === v1.sum.income.total - 234567 && v2.sum.expenses.total === v1.sum.expenses.total - 50000
    && v2.sum.result === v1.sum.result - 234567 + 50000 && line(v2)?.netCents === 1000000, { before: v1.sum?.result, after: v2.sum?.result });
  const dPlat2 = (await admin("GET", `/admin/finance/detail?month=${M}&kind=platform&key=${encodeURIComponent(`E2E Plat ${run}`)}`)).body;
  check("e2e: the original stays voided in the history, the copy says what it corrects", dPlat2?.records.length === 1 && dPlat2.records[0].id === fix.body?.id
    && dPlat2.records[0].note.includes(`Corrige ${inc1.slice(0, 8)}`) && v2.inc.entries.some((e) => e.id === inc1 && e.voidedAt), dPlat2);
  const badFix = await admin("POST", "/admin/finance/correct", { table: "income", id: inc1, amountCents: 5 });
  const badTable = await admin("POST", "/admin/finance/correct", { table: "users", id: inc1, amountCents: 5 });
  const badAmount = await admin("POST", "/admin/finance/correct", { table: "expenses", id: fixExp.body?.id, amountCents: -1 });
  check("e2e: corrections refuse voided records, other tables and bad amounts", badFix.status === 404 && badTable.status === 404 && badAmount.status === 400, [badFix.status, badTable.status, badAmount.status]);

  // Editing an expense can change account, category, date, amount, VAT and note, refreshing D1 and every view.
  const newAccName = `Cuenta Josue ${run}`;
  const newCatName = `Mobiliario ${run}`;
  const expEdited = await admin("POST", "/admin/finance/correct", {
    table: "expenses",
    id: fixExp.body?.id,
    amountCents: 232000,
    concept: `E2E gasto editado ${run}`,
    date: `${M}-09`,
    paidFrom: newAccName,
    category: newCatName,
    vatCents: 32000,
    note: "Pagado desde tarjeta personal",
  });
  const expBadAcc = await admin("POST", "/admin/finance/correct", { table: "expenses", id: expEdited.body?.id, amountCents: 232000, paidFrom: "   " });
  const expList = (await admin("GET", `/admin/finance/expenses?month=${M}`)).body;
  const editedRow = expList?.entries?.find((e) => e.id === expEdited.body?.id);
  const oldRow = expList?.entries?.find((e) => e.id === fixExp.body?.id);
  const byNewAcc = editedRow?.accountId ? (await admin("GET", `/admin/finance/expenses?month=${M}&accountId=${editedRow.accountId}`)).body?.entries ?? [] : [];
  const dExp2 = (await admin("GET", `/admin/finance/detail?month=${M}&kind=general&key=${expEdited.body?.id}`)).body;
  const sumAfterEdit = (await admin("GET", `/admin/finance/summary?month=${M}`)).body;
  check("e2e: editing an expense updates account, category, VAT and every finance view",
    expEdited.status === 200 && expBadAcc.status === 400
    && oldRow?.voidedAt != null && editedRow?.voidedAt == null
    && editedRow?.paidFrom === newAccName && !!editedRow?.accountId
    && editedRow?.category === newCatName && !!editedRow?.categoryId
    && editedRow?.amountCents === 232000 && editedRow?.spentOn === `${M}-09` && editedRow?.vatCents === 32000
    && byNewAcc.some((e) => e.id === expEdited.body?.id)
    && dExp2?.records?.[0]?.paidFrom === newAccName && dExp2?.accounts?.includes(newAccName)
    && sumAfterEdit?.paidFrom?.some((p) => p.account === newAccName && p.cents >= 232000),
    { status: expEdited.status, badAcc: expBadAcc.status, editedRow, dExp2 });

  // Confirming an automatic fixed expense accepts the account it was paid from, date and real amount.
  const initRecAcc = `Cuenta Inicial ${run}`;
  const autoRec = await admin("POST", "/admin/finance/recurring", { name: `Renta auto ${run}`, expectedCents: 150000, auto: true, paidFrom: initRecAcc });
  const curMonthNow = homeDay.slice(0, 7);
  const beforeConfirm = (await admin("GET", `/admin/finance/expenses?month=${curMonthNow}`)).body;
  const autoRecRow = beforeConfirm?.recurring?.find((r) => r.id === autoRec.body?.id);
  const autoDraftInit = beforeConfirm?.entries?.find((e) => e.id === autoRecRow?.unconfirmedId);
  check("e2e: an automatic fixed expense uses its configured default account",
    autoRec.status === 200 && autoRecRow?.paidFrom === initRecAcc && autoDraftInit?.paidFrom === initRecAcc,
    { autoRecRow, autoDraftInit });

  // Changing the fixed cost's default account updates both the recurring rule and any unconfirmed automatic draft.
  const switchedRecAcc = `Cuenta Nueva Fijo ${run}`;
  const badRecAcc = await admin("PATCH", `/admin/finance/recurring/${autoRec.body?.id}`, { paidFrom: "  " });
  const patchedRecAcc = await admin("PATCH", `/admin/finance/recurring/${autoRec.body?.id}`, { paidFrom: switchedRecAcc });
  const afterSwitch = (await admin("GET", `/admin/finance/expenses?month=${curMonthNow}`)).body;
  const switchedRecRow = afterSwitch?.recurring?.find((r) => r.id === autoRec.body?.id);
  const switchedDraft = afterSwitch?.entries?.find((e) => e.id === autoRecRow?.unconfirmedId);
  check("e2e: changing a fixed cost's account updates the rule and unconfirmed automatic drafts",
    badRecAcc.status === 400 && patchedRecAcc.status === 200
    && switchedRecRow?.paidFrom === switchedRecAcc && !!switchedRecRow?.accountId
    && switchedDraft?.paidFrom === switchedRecAcc && switchedDraft?.accountId === switchedRecRow?.accountId,
    { badRecAcc: badRecAcc.status, patchedRecAcc: patchedRecAcc.status, switchedRecRow, switchedDraft });

  const badPaid = autoRecRow?.unconfirmedId ? await admin("POST", `/admin/finance/expenses/${autoRecRow.unconfirmedId}/paid`, { date: homeDay, paidFrom: "   " }) : null;
  const paidAccName = `Cuenta Renta ${run}`;
  const confirmed = autoRecRow?.unconfirmedId
    ? await admin("POST", `/admin/finance/expenses/${autoRecRow.unconfirmedId}/paid`, { date: homeDay, paidFrom: paidAccName, amountCents: 155000, note: "Transferencia SPEI" })
    : null;
  const afterConfirm = (await admin("GET", `/admin/finance/expenses?month=${curMonthNow}`)).body;
  const confirmedRow = afterConfirm?.entries?.find((e) => e.id === autoRecRow?.unconfirmedId);
  check("e2e: confirming a fixed expense records account, date, amount and note in D1",
    autoRec.status === 200 && badPaid?.status === 400 && confirmed?.status === 200
    && confirmedRow?.spentOn === homeDay && confirmedRow?.paidFrom === paidAccName && !!confirmedRow?.accountId
    && confirmedRow?.amountCents === 155000 && confirmedRow?.note === "Transferencia SPEI",
    { autoRecRow, badPaid: badPaid?.status, confirmed: confirmed?.status, confirmedRow });
}

// ---------- Card fees inside the lines that charge cards, the month's payments, and the cash flow ----------
{
  const { readFileSync } = await import("node:fs");
  const fee = (cents, n, ppm, fixed = 0) => Math.round((((cents * ppm) / 1_000_000 + n * fixed) * 1_160_000) / 1_000_000);
  // The bank statement (October 2026 BBVA, moved to 2032) only checks the terminal's rate; its service fees are an expense.
  const text = readFileSync(new URL("./fixtures/bbva-estado-2026-10.txt", import.meta.url), "utf8").replace(/2026/g, "2032");
  const M = "2032-10";
  const pre = await admin("POST", "/admin/finance/card/preview", { text });
  const t = pre.body?.totals;
  check("card: the statement is read (68 movements; fees 342.36 + VAT 54.77, as printed)", pre.status === 200 && pre.body.period === M && pre.body.movements.length === 68
    && t.feeCents === 34236 && t.vatCents === 5477 && pre.body.readFeesMatch === true && t.effectivePpm === 29327, { status: pre.status, n: pre.body?.movements?.length, t });
  const before = (await admin("GET", `/admin/finance/summary?month=${M}`)).body;
  const saved = await admin("POST", "/admin/finance/card", { text });
  const again = await admin("POST", "/admin/finance/card", { text });
  const after = (await admin("GET", `/admin/finance/summary?month=${M}`)).body;
  const line = after?.sheet?.general.filter((r) => r.concept === "Servicios bancarios BBVA · octubre 2032");
  check("card: a statement only books the bank's service fees (22.62); pasting it again replaces them; income does not move", saved.status === 200 && again.status === 200
    && after.income.total === before.income.total && after.expenses.variable - before.expenses.variable === 2262 && line?.length === 1 && line[0].category === "Comisiones bancarias", { line, before: before?.expenses, after: after?.expenses });
  const card = (await admin("GET", `/admin/finance/card?month=${M}`)).body;
  check("card: the statement checks the terminal's rate (374.51 taken; 2.5% + VAT of 12,770 is 370.33) and shows what has no card sale", card?.statement?.id === again.body?.id
    && card.check?.actualCents === 37451 && card.check.atRateCents === fee(1277000, 22, 25000) && card.gapCents === 1277000 && card.rates.terminal.ratePpm === 25000, { check: card?.check, gap: card?.gapCents });
  const mismatch = await admin("POST", "/admin/finance/card", { text: text.replace("Total Comisiones 342.36", "Total Comisiones 300.00") });
  const unreadable = await admin("POST", "/admin/finance/card/preview", { text: "hola" });
  check("card: a reading that does not match the printed total, or text with no period, is refused", mismatch.status === 409 && unreadable.status === 400, [mismatch.status, unreadable.status]);
  const removed = await admin("POST", `/admin/finance/card/${again.body?.id}/void`);
  const gone = (await admin("GET", `/admin/finance/summary?month=${M}`)).body;
  check("card: removing the statement removes its expense", removed.status === 200 && gone.expenses.variable === before.expenses.variable, gone?.expenses);

  // Fitune's online card sales pay Stripe; with no Stripe rate yet they carry no fee, and say so.
  const fsM = "2032-04"; // its web card sales: 780.00 in 2 orders (Fitune block above)
  const noRate = (await admin("GET", `/admin/finance/summary?month=${fsM}`)).body;
  const badRate = await admin("PUT", "/admin/finance/fee-rates/stripe", { ratePpm: 300000, fixedCents: 300 });
  const setRate = await admin("PUT", "/admin/finance/fee-rates/stripe", { ratePpm: 36000, fixedCents: 300, source: "smoke" });
  const withRate = (await admin("GET", `/admin/finance/summary?month=${fsM}`)).body;
  const fit = withRate?.sheet?.platforms.find((p) => p.name === "Fitune");
  const stripeFee = fee(78000, 2, 36000, 300);
  check("fees: Fitune's line nets the Stripe fee of its online card sales (3.6% + $3 + VAT); unknown rate = no fee, flagged", badRate.status === 400 && setRate.status === 200
    && noRate.sheet.fees.missing.includes("stripe") && noRate.income.platformFees === 0
    && fit?.feeCents === stripeFee && fit.grossCents - fit.netCents === stripeFee && withRate.income.platformFees === stripeFee
    && withRate.income.total === noRate.income.total - stripeFee && withRate.result === noRate.result - stripeFee, { fit, fees: withRate?.sheet?.fees, noRate: noRate?.income });
  check("fees: the sheet adds up with fees inside the lines", withRate.sheet.platformsNet + withRate.sheet.salesNetCents + withRate.sheet.otherIncomeCents === withRate.sheet.incomeNet
    && withRate.sheet.incomeNet === withRate.income.total && withRate.sheet.balanceNet === withRate.result && withRate.trend.at(-1).result === withRate.result, withRate?.sheet);
  // A front-desk card sale in Fitune goes through the terminal: 2.5% + VAT.
  const fs_post = (body) => fetch(`${BASE}/api/fitune/sales`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "chrome-extension://slou", Authorization: "Bearer dev-fitune-token" }, body: JSON.stringify(body) }).then((r) => r.status);
  const posSync = await fs_post({ from: "2032-06-01", to: "2032-06-30", rows: [
    { id: `fee-${run}-1`, orderNumber: 1, paidAt: "2032-06-10 17:00:00", channel: "pos", method: "card", status: "paid", amountCents: 95000, product: "4 Clases", customer: "Clienta" },
    { id: `fee-${run}-2`, orderNumber: 2, paidAt: "2032-06-11 17:00:00", channel: "pos", method: "cash", status: "paid", amountCents: 50000, product: "4 Clases", customer: "Clienta" },
  ] });
  const jun = (await admin("GET", `/admin/finance/summary?month=2032-06`)).body;
  check("fees: Fitune's front-desk card sales pay the terminal (2.5% + VAT); cash pays nothing", posSync === 200 && jun.sheet.fees.fitune.pos.feeCents === fee(95000, 1, 25000)
    && jun.sheet.platforms.find((p) => p.name === "Fitune")?.netCents === 145000 - fee(95000, 1, 25000), jun?.sheet?.fees);
  // Nueva venta's card sales (this month) carry the terminal's fee in their own lines.
  const cur = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 7);
  const now = (await admin("GET", `/admin/finance/summary?month=${cur}`)).body;
  const cardCounter = now.sheet.fees.counter;
  check("fees: Nueva venta's card sales net the terminal fee in their category lines", cardCounter.chargedCents > 0 && cardCounter.feeCents > 0
    && now.sheet.sales.filter((r) => r.kind === "counter").reduce((n, r) => n + r.cents - r.netCents, 0) === cardCounter.feeCents && now.income.counterFees === cardCounter.feeCents, cardCounter);
  await admin("PUT", "/admin/finance/fee-rates/stripe", { ratePpm: null, fixedCents: 0 });

  // The month's payments: each platform pays the calendar month on its day of the next one.
  const PM = "2026-06";
  await admin("POST", "/admin/finance/income", { sourceId: "src-totalpass", period: PM, receivedOn: "2026-07-10", amountCents: 900000 });
  await admin("POST", "/admin/fitune/import", { kind: "attendance", commit: true, rows: [{ email: `wh-${run}@slou.test`, name: `Wh Pago ${run}`, phone: "", classDate: `${PM}-12`, classTime: "08:00", className: "Pulse", status: "attended", payment: "wellhub" }] });
  const pay = (await admin("GET", `/admin/finance/summary?month=${PM}`)).body?.payments;
  const tp = pay?.items.find((i) => i.sourceId === "src-totalpass"), wh = pay?.items.find((i) => i.sourceId === "src-wellhub");
  check("payments: a payment arrived says when; one past its day is late; the month waits for it", tp?.status === "received" && tp.receivedOn === "2026-07-10" && tp.expectedOn === "2026-07-11"
    && wh?.status === "late" && wh.expectedOn === "2026-07-17" && pay.state === "waiting" && pay.late === 1, pay);
  const badDay = await admin("PATCH", "/admin/finance/sources/src-wellhub", { payDay: 31 });
  check("payments: the pay day is 1 to 28", badDay.status === 400, badDay.body);

  // The cash flow: by the day money moved, in cycles from the 18th (June's: 18 Jun–17 Jul, with June's platform payments).
  await admin("POST", "/admin/finance/expenses", { concept: `Flujo ${run}`, category: "Limpieza", period: "2026-07", spentOn: "2026-07-05", amountCents: 120000, paidFrom: "SLOU" });
  await admin("POST", "/admin/finance/expenses", { concept: `Sin fecha ${run}`, category: "Limpieza", period: "2026-06", amountCents: 5000, paidFrom: "SLOU" });
  const flow = (await admin("GET", "/admin/finance/cashflow?month=2026-06")).body;
  const tpIn = flow?.income.payments.find((p) => p.label === "TotalPass");
  check("cash flow: the cycle runs 18 Jun–17 Jul; June's TotalPass payment counts on the day it arrived, saying which month it pays", flow?.from === "2026-06-18" && flow.to === "2026-07-17"
    && tpIn?.cents === 900000 && tpIn.period === "2026-06" && tpIn.on === "2026-07-10" && flow.expenses.spent.some((e) => e.concept === `Flujo ${run}`)
    && flow.undated.expenses.some((e) => e.concept === `Sin fecha ${run}`) && flow.result === flow.income.total - flow.expenses.total, flow);
  const day1 = await admin("PUT", "/admin/finance/cashflow/cycle-day", { day: 1 });
  const cal = (await admin("GET", "/admin/finance/cashflow?month=2026-07")).body;
  const day0 = await admin("PUT", "/admin/finance/cashflow/cycle-day", { day: 0 });
  await admin("PUT", "/admin/finance/cashflow/cycle-day", { day: 18 });
  check("cash flow: day 1 makes cycles calendar months; the day is 1 to 28", day1.status === 200 && cal.from === "2026-07-01" && cal.to === "2026-07-31" && day0.status === 400, { from: cal?.from, to: cal?.to, day0: day0.status });
}

// ---------- A teacher payment made days before: dated on its day, and its day corrected later ----------
{
  const today = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  const shiftDay = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const past = shiftDay(today, -5), earlier = shiftDay(today, -9), tomorrow = shiftDay(today, 1);
  const week = (d) => { const x = new Date(`${d}T00:00:00Z`); return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10); };
  const pd = await admin("POST", "/admin/finance/payments/batch", { date: past, weekStart: week(earlier), payments: [{ teacherId: meli, amountCents: 90000, method: "transfer", paidFrom: "SLOU" }] });
  const future = await admin("POST", "/admin/finance/payments/batch", { date: tomorrow, payments: [{ teacherId: meli, amountCents: 1000, method: "cash", paidFrom: "SLOU" }] });
  const listed = async (m) => (await admin("GET", `/admin/finance/payments?month=${m}`)).body?.payments ?? [];
  const row = (await listed(past.slice(0, 7))).find((p) => p.id === pd.body?.ids?.[0]);
  check("payroll: a quick payment can carry the day it was made (not today); a future day is refused", pd.status === 200 && row?.date === past && future.status === 400, { pd: pd.body, row, future: future.status });
  const fixed = await admin("POST", "/admin/finance/correct", { table: "payments", id: pd.body?.ids?.[0], amountCents: 90000, date: earlier, note: "Fecha del pago corregida" });
  const tooLate = await admin("POST", "/admin/finance/correct", { table: "payments", id: fixed.body?.id, amountCents: 90000, date: tomorrow });
  const after = [...(await listed(earlier.slice(0, 7))), ...(await listed(past.slice(0, 7)))];
  const copy = after.find((p) => p.id === fixed.body?.id), original = after.find((p) => p.id === pd.body?.ids?.[0]);
  const board = (await admin("GET", `/admin/finance/payroll?week=${week(earlier)}`)).body;
  check("payroll: changing a payment's day voids it and saves it on the new day, for the same week; never in the future", fixed.status === 200 && copy?.date === earlier && copy.amountCents === 90000
    && original?.voidedAt && tooLate.status === 400 && board?.recent.some((p) => p.id === fixed.body?.id && p.date === earlier && p.weekStart === week(earlier)), { copy, original, tooLate: tooLate.status });
  const edit = { table: "payments", id: fixed.body?.id, amountCents: 40000, date: earlier, method: "cash", paidFrom: `Caja de prueba ${run}` };
  const wrongMethod = await admin("POST", "/admin/finance/correct", { ...edit, method: "card" });
  const edits = await Promise.all([admin("POST", "/admin/finance/correct", edit), admin("POST", "/admin/finance/correct", edit)]);
  const newId = edits.find((r) => r.status === 200)?.body.id;
  const edited = await listed(earlier.slice(0, 7));
  const corrected = edited.find((p) => p.id === newId);
  const payroll = (await admin("GET", `/admin/finance/payroll?week=${week(earlier)}`)).body;
  check("payroll: edits update amount, method and account once, preserving teacher, week and history", wrongMethod.status === 400
    && edits.filter((r) => r.status === 200).length === 1 && edited.some((p) => p.id === edit.id && p.voidedAt)
    && corrected?.amountCents === 40000 && corrected.teacherId === meli && corrected.method === "cash" && corrected.paidFrom === edit.paidFrom
    && payroll?.recent.some((p) => p.id === newId && p.weekStart === week(earlier)), { edits, corrected });
}

// ---------- Inactive teachers leave visible, uncovered slots for staff ----------
{
  const teacher = (await admin("POST", "/admin/finance/teachers", { name: `Titular inactiva ${run}`, scheme: "per_class_flat", rateCents: 20000 })).body.id;
  const cover = (await admin("POST", "/admin/finance/teachers", { name: `Cobertura activa ${run}`, scheme: "per_class_flat", rateCents: 25357 })).body.id;
  const date = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  const next = new Date(Date.parse(`${date}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const wd = ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  await admin("POST", "/admin/finance/schedule", { teacherId: teacher, weekdays: [wd], times: ["13:47", "13:57"] });
  const slots = (await admin("GET", "/admin/finance/schedule")).body.slots.filter((s) => s.teacherId === teacher);
  const slotId = slots.find((s) => s.time === "13:47")?.id;
  const cancelId = slots.find((s) => s.time === "13:57")?.id;
  await admin("PATCH", `/admin/finance/teachers/${teacher}`, { active: false });
  const day = (await admin("GET", `/staff/classes/day?date=${date}`)).body;
  const agenda = (await admin("GET", `/staff/bookings/agenda?from=${date}`)).body;
  const board = async () => (await admin("GET", `/admin/finance/payroll?week=${date}`)).body;
  const calendar = async (d) => (await admin("GET", `/staff/bookings/calendar?from=${d}`)).body.classes;
  check("agenda and payroll keep an inactive teacher's live slot visible to staff as uncovered", day.slots.some((s) => s.slotId === slotId && s.needsTeacher && !s.classId)
    && agenda.classes.some((k) => k.time === "13:47" && k.needsTeacher) && (await board()).unassigned.some((k) => k.id === slotId)
    && !(await calendar(date)).some((k) => k.time === "13:47"), { slotId, agenda: agenda.classes });
  await admin("PUT", "/staff/classes/day/teachers", { date: next, changes: [{ scheduleId: slotId, teacherId: cover }] });
  check("an active cover makes an inactive regular teacher's slot available", (await calendar(next)).some((k) => k.time === "13:47" && k.teacherId === cover));
  const rejected = await admin("POST", "/staff/classes", { teacherId: teacher, date, scheduleId: slotId, people: 1 });
  const recorded = await admin("POST", "/staff/classes", { teacherId: cover, date, scheduleId: slotId, people: 1 });
  const cancelled = await admin("POST", "/admin/finance/classes", { teacherId: teacher, date, scheduleId: cancelId, cancelled: true });
  const result = await board();
  check("an uncovered slot can be recorded with its actual teacher or cancelled with zero pay", rejected.status === 404 && recorded.status === 200
    && cancelled.body.payCents === 0 && !result.unassigned.some((k) => k.id === slotId || k.id === cancelId)
    && result.teachers.find((t) => t.id === cover)?.weekCents === 25357);
}

// ---------- Reassigned classes with a payment still on the former teacher ----------
{
  const former = (await admin("POST", "/admin/finance/teachers", { name: `Titular ${run}`, scheme: "per_class_flat", rateCents: 20000 })).body.id;
  const substitute = (await admin("POST", "/admin/finance/teachers", { name: `Suplente ${run}`, scheme: "per_class_flat", rateCents: 20000 })).body.id;
  const date = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  const plan = (await admin("POST", "/staff/classes/extra", { date, time: "19:37", teacherId: former })).body.id;
  const first = await admin("POST", "/admin/finance/classes", { teacherId: former, planId: plan, date, people: 3 });
  const payment = await admin("POST", "/admin/finance/payments/batch", { date, weekStart: date, payments: [{ teacherId: former, amountCents: 20000, method: "transfer", paidFrom: "SLOU", note: "Referencia del banco" }] });
  const id = payment.body?.ids?.[0];
  const board = async () => (await admin("GET", `/admin/finance/payroll?week=${date}`)).body;
  const normal = await board();
  await admin("POST", `/admin/finance/classes/${first.body.id}/void`);
  const replacement = await admin("POST", "/admin/finance/classes", { teacherId: substitute, planId: plan, date, people: 3 });
  const changed = await board();
  check("payroll: a reassigned class flags the original payment without counting it for the substitute", replacement.status === 200
    && !normal.reviews.some((x) => x.id === id) && changed.reviews.some((x) => x.id === id && x.amountCents === 20000 && x.currentTeacher === `Suplente ${run}`)
    && changed.teachers.find((x) => x.id === substitute)?.registeredWeekCents === 0, { changed: changed.reviews });
  const edited = await admin("POST", "/admin/finance/correct", { table: "payments", id, teacherId: substitute, amountCents: 20000, date });
  const resolved = await board();
  const list = (await admin("GET", `/admin/finance/payments?month=${date.slice(0, 7)}`)).body.payments;
  check("payroll: correcting the beneficiary resolves the review and preserves week and payment reference", edited.status === 200
    && !resolved.reviews.some((x) => x.id === id) && resolved.teachers.find((x) => x.id === substitute)?.registeredWeekCents === 20000
    && list.some((x) => x.id === edited.body.id && x.teacherId === substitute && x.weekStart === normal.week.start && x.note.startsWith("Referencia del banco"))
    && list.some((x) => x.id === id && x.voidedAt), { resolved: resolved.reviews, edited: edited.body });
}

// ---------- Teachers are paid on the week's last day with classes (usually Sunday) ----------
{
  const year = 1000 + Math.floor(Math.random() * 190);
  const mon = (() => { for (let d = 1; d <= 7; d++) { const iso = `${year}-05-0${d}`; if (new Date(`${iso}T00:00:00Z`).getUTCDay() === 1) return iso; } })();
  const plus = (n) => new Date(Date.parse(`${mon}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const empty = (await admin("GET", `/admin/finance/payroll?week=${mon}`)).body?.week;
  await admin("POST", "/staff/classes", { teacherId: meli, date: plus(2), time: "09:00", people: 2 });
  await admin("POST", "/staff/classes", { teacherId: sof, date: plus(5), time: "10:00", people: 3 });
  const worked = (await admin("GET", `/admin/finance/payroll?week=${mon}`)).body?.week;
  const now = (await admin("GET", "/admin/finance/payroll")).body;
  const paid = await admin("POST", "/admin/finance/payments/batch", { weekStart: mon, payments: [{ teacherId: meli, amountCents: 5000, method: "cash", paidFrom: "SLOU" }] });
  const rec = (await admin("GET", `/admin/finance/payroll?week=${mon}`)).body?.recent?.find((p) => p.id === paid.body?.ids?.[0]);
  check("payroll: a past week is paid on its last day with classes (Sunday if none); the running week, today; a payment without a day takes it",
    empty?.payOn === plus(6) && worked?.payOn === plus(5) && now?.week?.payOn === now?.today && rec?.date === plus(5) && rec.weekStart === mon, { empty: empty?.payOn, worked: worked?.payOn, now: now?.week?.payOn, rec });
}

// ---------- Home payroll alert waits until a teacher reaches her last planned class day of the week ----------
{
  const alertTeacherName = `AlertaUltimoDia ${run}`;
  const tRes = await admin("POST", "/admin/finance/teachers", { name: alertTeacherName, scheme: "per_class_flat", rateCents: 25000 });
  const alertTeacherId = tRes.body?.id;
  const homePayAlert = async () => (await admin("GET", "/staff/home")).body?.alerts?.find((a) => a.href === "/admin/pagos")?.text ?? null;
  const baselineAlert = await homePayAlert();
  const cls = await admin("POST", "/staff/classes", { teacherId: alertTeacherId, date: todayIso, time: "13:00", people: 2 });
  let suppressedWhileFuture = true;
  if (weekday < 7) {
    await admin("POST", "/admin/finance/schedule", { teacherId: alertTeacherId, weekdays: [weekday + 1], time: "14:00" });
    const rowInProgress = (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === alertTeacherId);
    const alertWhileFuture = await homePayAlert();
    suppressedWhileFuture = rowInProgress?.payState === "in_progress" && alertWhileFuture === baselineAlert && !(alertWhileFuture ?? "").includes(alertTeacherName);
    const slotId = (await admin("GET", "/admin/finance/schedule")).body?.slots?.find((s) => s.teacherId === alertTeacherId && s.weekday === weekday + 1 && s.time === "14:00")?.id;
    if (slotId) await admin("POST", `/admin/finance/schedule/${slotId}/remove`, {});
  }
  const rowOnLastDay = (await admin("GET", "/admin/finance/payroll")).body?.teachers?.find((x) => x.id === alertTeacherId);
  const alertOnLastDay = await homePayAlert();
  check("home payroll alert: hidden while teacher still has planned classes later in the week, shown on her last planned day",
    suppressedWhileFuture && rowOnLastDay?.payState === "due_today" && alertOnLastDay !== null && alertOnLastDay !== baselineAlert,
    { suppressedWhileFuture, payState: rowOnLastDay?.payState, baselineAlert, alertOnLastDay });
  if (cls.body?.id) await admin("POST", `/staff/classes/${cls.body.id}/void`);
  if (alertTeacherId) await admin("PATCH", `/admin/finance/teachers/${alertTeacherId}`, { active: false });
}

// ---------- Client experience Phases 1-4: schedule transparency, urgency, milestones, preferences, staff badges ----------
{
  const cx = client();
  const todayMmDd = todayIso.slice(5, 10);
  const cxReg = await register(cx, {
    firstName: "Motiva", lastName: `C${run}`, phone: `59${phoneSeed}9`,
    email: `motiva-${run}@slou.test`, birthday: todayMmDd,
  });
  const cxUser = cxReg.body?.user;
  // Create a 1-class package expiring in 3 days so urgency is 'expiring', plus a class today.
  const cxPack = (await admin("POST", "/staff/catalog", {
    name: `Pack Urgencia ${run}`, category: "other", priceCents: 35000,
    package: { credits: 1, days: 4 },
  })).body?.product;
  await sell(admin, {
    customerPublicId: cxUser.publicId, items: [{ productId: cxPack.id, qty: 1 }], paymentMethod: "card",
  });
  await admin("PUT", "/admin/booking-settings", { clientBooking: true });
  await admin("POST", "/staff/classes/extra", { date: tomorrow, time: "18:30", teacherId: meli });
  await cx("POST", "/me/waiver", { accept: true, notes: "" });

  const sch1 = (await cx("GET", "/me/schedule")).body;
  const cls1 = sch1?.classes?.find((k) => k.date === tomorrow && k.time === "18:30");
  const pack1 = sch1?.packages?.find((p) => p.name === `Pack Urgencia ${run}`);
  check("client ux: schedule exposes waitlistCount, freeCancelLocal, daysLeft and urgency",
    typeof cls1?.waitlistCount === "number" && typeof cls1?.freeCancelLocal === "string" && cls1.freeCancelLocal.length === 16
    && typeof cls1?.freeCancelUntil === "string" && pack1?.urgency === "expiring" && typeof pack1?.daysLeft === "number" && pack1.daysLeft <= 4
    && sch1?.notifyNudges === true,
    { cls1, pack1, notifyNudges: sch1?.notifyNudges });

  const prefsBad = await cx("PATCH", "/me/preferences", { weeklyGoal: 9 });
  const prefsOk = await cx("PATCH", "/me/preferences", { weeklyGoal: 4, notifyNudges: false });
  const prefsGet = (await cx("GET", "/me/preferences")).body;
  check("client ux: preferences persist weeklyGoal and notifyNudges with validation",
    prefsBad.status === 400 && prefsOk.status === 200 && prefsGet?.weeklyGoal === 4 && prefsGet?.notifyNudges === false,
    { prefsBad: prefsBad.status, prefsOk: prefsOk.body, prefsGet });

  const statsBefore = (await cx("GET", "/me/stats")).body;
  check("client ux: new client has welcomeStage 0/3 and custom weeklyGoal",
    statsBefore?.welcomeStage?.done === 0 && statsBefore?.welcomeStage?.target === 3 && statsBefore?.weeklyGoal === 4 && statsBefore?.notifyNudges === false,
    statsBefore);

  const bk = await cx("POST", "/me/bookings", { date: tomorrow, time: "18:30" });
  const roster = (await admin("GET", `/staff/bookings/roster?date=${tomorrow}&time=18:30`)).body;
  const cxRow = roster?.bookings?.find((r) => r.userId === cxUser.id);
  check("client ux: staff roster shows 1ª clase milestone tag for first-timer",
    bk.status === 200 && cxRow?.milestoneTag === "1ª clase", { bk: bk.status, cxRow });

  // Also test birthday + 1ª clase tag when class is on today's date!
  await admin("POST", "/staff/classes/extra", { date: todayIso, time: "22:30", teacherId: meli });
  const bkToday = await admin("POST", "/staff/bookings", { userId: cxUser.id, date: todayIso, time: "22:30", via: "courtesy" });
  const rosterToday = (await admin("GET", `/staff/bookings/roster?date=${todayIso}&time=22:30`)).body;
  const cxTodayRow = rosterToday?.bookings?.find((r) => r.userId === cxUser.id);
  check("client ux: staff roster combines birthday and 1ª clase on her birthday",
    bkToday.status === 200 && cxTodayRow?.milestoneTag === "Cumpleaños · 1ª clase", cxTodayRow);

  // Check in today's class -> stats total becomes 1 and justHitMilestone === 1.
  await admin("POST", `/staff/bookings/${bkToday.body.booking.id}/checkin`, {});
  const statsAfter = (await cx("GET", "/me/stats")).body;
  check("client ux: check-in advances welcomeStage to 1/3 and triggers milestone 1",
    statsAfter?.total === 1 && statsAfter?.reachedMilestone === 1 && statsAfter?.justHitMilestone === 1
    && statsAfter?.welcomeStage?.done === 1 && statsAfter?.classesToNextMilestone === 4,
    statsAfter);
}

console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
