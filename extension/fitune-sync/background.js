// Every 10 minutes: read the next two days of classes in Fitune's admin (the
// whole next week once an hour) and post their bookings to Slou.
const DEFAULT_BASE = "https://slou-loyalty.slou-loyalty.workers.dev";
const ADMIN_URL = "https://admin.fitune.io/admin/app/calendar";
const EVERY_MIN = 10, FULL_EVERY_MS = 60 * 60 * 1000;

const schedule = () => chrome.alarms.create("sync", { periodInMinutes: EVERY_MIN, delayInMinutes: 1 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "sync") sync(false); });
chrome.runtime.onMessage.addListener((m, _s, send) => {
  if (m?.type === "sync-now") { sync(true).then(send); return true; }
});

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

function loaded(tabId) {
  return new Promise((ok) => {
    const on = (id, info) => { if (id === tabId && info.status === "complete") { chrome.tabs.onUpdated.removeListener(on); ok(); } };
    chrome.tabs.onUpdated.addListener(on);
    setTimeout(() => { chrome.tabs.onUpdated.removeListener(on); ok(); }, 30_000);
  }).then(() => sleep(6000)); // Fitune's app boots after the page loads
}

// An open admin tab, or a pinned one in the background.
async function adminTab() {
  const [tab] = await chrome.tabs.query({ url: "https://admin.fitune.io/*" });
  if (tab) return tab;
  const t = await chrome.tabs.create({ url: ADMIN_URL, active: false, pinned: true });
  await loaded(t.id);
  return t;
}

async function ask(tabId, days) {
  try { return await chrome.tabs.sendMessage(tabId, { type: "collect", days }); }
  catch { return { error: "not_ready" }; }
}

async function save(status) {
  await chrome.storage.local.set({ status: { ...status, at: new Date().toISOString() } });
  await chrome.action.setBadgeText({ text: status.ok ? "" : "!" });
  await chrome.action.setBadgeBackgroundColor({ color: "#b3261e" });
  return status;
}

let running = null;
function sync(full) {
  running ??= run(full).finally(() => { running = null; });
  return running;
}

async function run(full) {
  const { token, base, lastFull = 0 } = await chrome.storage.local.get(["token", "base", "lastFull"]);
  if (!token) return save({ ok: false, error: "Falta el token de Slou (abre la extensión y pégalo)." });
  const wide = full || Date.now() - lastFull > FULL_EVERY_MS;
  const days = wide ? 8 : 2;
  const tab = await adminTab();
  let res = await ask(tab.id, days);
  if (res?.error === "not_ready") {
    await chrome.tabs.reload(tab.id);
    await loaded(tab.id);
    res = await ask(tab.id, days);
  }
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
  if (wide) await chrome.storage.local.set({ lastFull: Date.now() });
  return save({ ok: true, days, classes: res.scanned.length, rows: res.rows.length, cancelled: body.cancelled, issues: body.result?.issues ?? [] });
}
