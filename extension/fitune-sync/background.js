// Reads today's and tomorrow's classes in Fitune's admin and posts their
// bookings to Slou; when.js decides how often (by class hours, week on Sunday).
importScripts("when.js", "platforms.js");
const DEFAULT_BASE = "https://slou.jpblabs.workers.dev";
const ADMIN_URL = "https://admin.fitune.io/admin/app/calendar";
const EVERY_MIN = 10;

const schedule = () => chrome.alarms.create("sync", { periodInMinutes: EVERY_MIN, delayInMinutes: 1 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "sync") { sync(false); nightly(); } });
chrome.runtime.onMessage.addListener((m, _s, send) => {
  if (m?.type === "sync-now") { sync(true).then(send); return true; } // two days, right away
  if (m?.type === "sync-platforms") { platforms(null).then(send); return true; }
  if (m?.type === "review-calendar") { exclusive(readCalendarReview).then(send); return true; }
});

// Fitpass, TotalPass and Wellhub check-ins, once a night (platforms.js).
let platformRun = null;
async function nightly() {
  const { lastPlatformsDate = "" } = await chrome.storage.local.get("lastPlatformsDate");
  const due = platformsDue(new Date(), lastPlatformsDate);
  // Counted on every attempt: a closed portal session waits for the next night.
  if (due) { await chrome.storage.local.set({ lastPlatformsDate: due.date }); platforms(due); }
}
function platforms(due) {
  const today = localParts(new Date()).date;
  const d = due ?? { from: addDays(today, -(SYNC_DAYS - 1)), to: today };
  platformRun ??= exclusive(() => syncPlatforms(d.from, d.to)).finally(() => { platformRun = null; });
  return platformRun;
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

function loaded(tabId) {
  return new Promise((ok) => {
    const on = (id, info) => { if (id === tabId && info.status === "complete") { chrome.tabs.onUpdated.removeListener(on); ok(); } };
    chrome.tabs.onUpdated.addListener(on);
    setTimeout(() => { chrome.tabs.onUpdated.removeListener(on); ok(); }, 30_000);
  }).then(() => sleep(6000)); // Fitune's app boots after the page loads
}

// The extension's own pinned admin tab, else any open one, else a new pinned one.
async function adminTab() {
  const [own] = await chrome.tabs.query({ url: "https://admin.fitune.io/*", pinned: true });
  const [tab] = own ? [own] : await chrome.tabs.query({ url: "https://admin.fitune.io/*" });
  return tab ?? ownTab();
}
async function ownTab() {
  const [own] = await chrome.tabs.query({ url: "https://admin.fitune.io/*", pinned: true });
  if (own) return own;
  const t = await chrome.tabs.create({ url: ADMIN_URL, active: false, pinned: true });
  await loaded(t.id);
  return t;
}

async function ask(tabId, msg) {
  try { return await chrome.tabs.sendMessage(tabId, msg); }
  catch { return { error: "not_ready" }; }
}

// Ask the admin page; on any failure, reload (or open) the extension's own tab and
// ask once more. A tab left open across a Fitune deploy keeps its old code, whose
// API calls answer 404 (10-nov) until the page is loaded again; the user's own
// tabs are never reloaded.
async function askFitune(msg) {
  let tab = await adminTab();
  let res = await ask(tab.id, msg);
  if (res?.error) {
    tab = tab.pinned ? tab : await ownTab();
    await chrome.tabs.reload(tab.id);
    await loaded(tab.id);
    res = await ask(tab.id, msg);
  }
  return res;
}

// Fitune's own sales (web and front desk), from the 1st of last month to today,
// at most once an hour: Slou rebuilds those months' Fitune income from them.
const SALES_EVERY_MS = 60 * 60_000;
async function syncSales(token, base, force) {
  const { lastSales = 0 } = await chrome.storage.local.get("lastSales");
  if (!force && Date.now() - lastSales < SALES_EVERY_MS) return null;
  await chrome.storage.local.set({ lastSales: Date.now() });
  const today = localParts(new Date()).date;
  const from = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);
  const post = (body) => fetch(`${base || DEFAULT_BASE}/api/fitune/sales`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const res = await askFitune({ type: "sales", from, to: today });
  if (!res || res.error) {
    const error = res?.error === "not_ready" ? "Fitune no está listo" : `Fitune: ${res?.error ?? "sin respuesta"}`;
    await post({ error }).catch(() => {});
    return `Ventas: ${error}.`;
  }
  try {
    const r = await post({ from, to: today, rows: res.rows });
    if (r.status !== 200) return `Ventas: Slou ${r.body?.error ?? r.status}.`;
    const money = (c) => (c / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
    return `Ventas desde el ${from}: ${r.body.paid} pagadas (web ${money(r.body.webCents)}, recepción ${money(r.body.posCents)}).`;
  } catch (e) {
    return `Ventas: Slou no respondió (${e.message}).`;
  }
}

async function save(status) {
  // Returned with its time too: "Sincronizar ahora" shows this answer directly.
  const stamped = { ...status, at: new Date().toISOString() };
  await chrome.storage.local.set({ status: stamped });
  await chrome.action.setBadgeText({ text: status.ok ? "" : "!" });
  await chrome.action.setBadgeBackgroundColor({ color: "#b3261e" });
  return stamped;
}

// One job at a time: the Fitune read and the platform portals each open hidden
// tabs, and run together they slowed Fitune past the bridge's 150 s (11:14, 9-nov).
let queue = Promise.resolve();
function exclusive(job) {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

async function readCalendarReview() {
  try {
    const { token, base } = await chrome.storage.local.get(["token", "base"]);
    if (!token) return { error: "Falta guardar el token de SLOU." };
    const result = await askFitune({ type: "calendar-review", ...calendarWindow(new Date()) });
    if (!result || result.error) return { error: `Fitune: ${result?.error ?? "sin respuesta"}` };
    const response = await fetch(`${base || DEFAULT_BASE}/api/fitune/calendar-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ from: result.from, to: result.to, events: result.events }),
    });
    const data = await response.json();
    if (!response.ok) return { error: `SLOU: ${data.error ?? response.status}` };
    return data;
  } catch (e) {
    return { error: `No se pudo guardar la revisión: ${e.message}` };
  }
}

let running = null;
function sync(manual) {
  running ??= exclusive(() => run(manual)).finally(() => { running = null; });
  return running;
}

async function run(manual) {
  const { token, base, lastRun = 0, lastFullDate = "" } = await chrome.storage.local.get(["token", "base", "lastRun", "lastFullDate"]);
  if (!token) return save({ ok: false, error: "Falta el token de Slou (abre la extensión y pégalo)." });
  const p = manual ? { days: 2, full: false } : plan(new Date(), lastRun, lastFullDate);
  if (!p) return { skipped: true };
  const { days } = p;
  // Counted on every attempt, so an error outside class hours still waits an hour.
  await chrome.storage.local.set({ lastRun: Date.now() });
  const res = await askFitune({ type: "collect", days });
  if (res?.error === "not_ready") return save({ ok: false, error: "Fitune no está listo: revisa que la sesión del estudio esté iniciada en admin.fitune.io." });
  if (!res || res.error) return save({ ok: false, error: `Fitune: ${res?.error ?? "sin respuesta"}` });

  let r;
  try {
    r = await fetch(`${base || DEFAULT_BASE}/api/fitune/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ rows: res.rows, scanned: res.scanned }),
    });
  } catch (e) {
    return save({ ok: false, error: `Slou no respondió: ${e.message}` });
  }
  const body = await r.json().catch(() => null);
  if (!r.ok) return save({ ok: false, error: r.status === 401 ? "Slou rechazó el token." : `Slou: ${body?.error ?? r.status}` });
  if (p.full) await chrome.storage.local.set({ lastFullDate: p.date });
  const salesNote = await syncSales(token, base, manual);
  const notes = [res.partial ? `Fitune lento: se leyeron ${res.scanned.length} de ${res.classes} clases; el resto en la siguiente vuelta.` : null, salesNote].filter(Boolean);
  return save({ ok: true, days, classes: res.scanned.length, rows: res.rows.length, cancelled: body.cancelled, issues: body.result?.issues ?? [],
    ...(notes.length ? { note: notes.join("\n") } : {}) });
}
