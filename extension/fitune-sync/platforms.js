// Nightly: the check-ins Fitpass, TotalPass and Wellhub validated in the last 7
// days, read from each portal with the session already open in Chrome, posted to
// Slou (POST /api/fitune/platform-checkins), which replaces that range. The
// platforms pay by their own check-ins, so this keeps Finanzas → Plataformas current.
const NIGHT_HOUR = 23; // Mexico City; a missed night runs the next time Chrome is open
const SYNC_DAYS = 7;
const WELLHUB_GYM = "ac42b9ca-4e28-49b9-bc3c-95625fa39708";

const pad = (n) => String(n).padStart(2, "0");
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Runs once a night: after NIGHT_HOUR, or any hour if a whole night was missed.
function platformsDue(now, lastDate = "") {
  const t = localParts(now);
  if (lastDate >= t.date) return null;
  if (t.hour >= NIGHT_HOUR || lastDate < addDays(t.date, -1)) return { from: addDays(t.date, -(SYNC_DAYS - 1)), to: t.date, date: t.date };
  return null;
}

// ---- Parsers (pure, tested in scripts/extension-platforms.test.mjs) ----

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// "2026-11-08 07:00", "08/11/2026 7:00", "2026-11-08T07:00:00" → { date, time }
function dateTime(s) {
  const m = /(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})\/(\d{4}))(?:[ T](\d{1,2}):(\d{2}))?/.exec(s ?? "");
  if (!m) return null;
  const date = m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6]}-${pad(m[5])}-${pad(m[4])}`;
  return { date, time: m[7] ? `${pad(m[7])}:${m[8]}` : null };
}

// Fitpass attendance_lists.csv: id, fecha, asistencia ("n / m"), clase, ...
function fitpassLists(csv) {
  const [head, ...rows] = parseCsv(csv);
  if (!head || !/id/i.test(head[0])) return null;
  return rows.map((r) => {
    const when = dateTime(r[1]);
    const n = /(\d+)\s*\/\s*\d+/.exec(r[2] ?? "");
    return when && { id: r[0].trim(), ...when, count: n ? Number(n[1]) : 0 };
  }).filter(Boolean);
}

const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();

// /attendance_lists/<id>: rows of the table, column 3 the client ("Name email"),
// column 7 the status; only "ASISTIÓ" counts.
function fitpassNames(html) {
  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(html)?.[1] ?? "";
  const names = [];
  for (const tr of body.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (tr.match(/<td[\s\S]*?<\/td>/gi) ?? []).map(text);
    if (!/ASISTI/i.test(cells[7] ?? "")) continue;
    names.push((cells[3] ?? "").replace(/\S+@\S+/g, "").trim() || null);
  }
  return names;
}

// Wellhub's month page text: after "Check-ins per day", pairs "Nov 8\n2 check-ins".
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function wellhubDays(pageText, year) {
  const i = pageText.indexOf("Check-ins per day");
  if (i < 0) return null;
  const out = [];
  for (const m of pageText.slice(i).matchAll(/\b([A-Z][a-z]{2})\s+(\d{1,2})\s*\n\s*(\d+)\s+check-ins?\b/g)) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo) out.push({ date: `${year}-${pad(mo)}-${pad(m[2])}`, count: Number(m[3]) });
  }
  return out;
}

const CURP = /\s*[A-Z]{4}\d{6}[A-Z0-9]{8}$/;

// ---- Readers (Chrome) ----

class NotLoggedIn extends Error { constructor() { super("not_logged_in"); } }

async function readFitpass(from, to) {
  const r = await fetch(`https://admin2.fitpass.com/attendance_lists.csv?from_date=${from}&to_date=${to}`, { credentials: "include" });
  const body = await r.text();
  if (!r.ok || /login|sign_in/i.test(new URL(r.url).pathname) || /^\s*</.test(body)) throw new NotLoggedIn();
  const lists = fitpassLists(body);
  if (!lists) throw new Error("csv_format");
  const rows = [];
  const todo = lists.filter((l) => l.count > 0 && l.date >= from && l.date <= to);
  // The portal answers empty with more than two requests at a time.
  for (let i = 0; i < todo.length; i += 2) {
    await Promise.all(todo.slice(i, i + 2).map(async (l) => {
      let names = [];
      for (let tries = 0; tries < 3 && !names.length; tries++) {
        if (tries) await sleep(1500);
        const h = await fetch(`https://admin2.fitpass.com/attendance_lists/${l.id}`, { credentials: "include" }).then((x) => x.text()).catch(() => "");
        names = fitpassNames(h);
      }
      // The count is what Fitpass pays: extra names are cut, missing ones go unnamed.
      for (let k = 0; k < l.count; k++) rows.push({ date: l.date, time: l.time, name: names[k] ?? null });
    }));
    await sleep(800);
  }
  return rows;
}

// Opens (or reuses) a background tab at url and runs fn in it once loaded.
async function inTab(state, url, fn, args = []) {
  if (state.tab) await chrome.tabs.update(state.tab.id, { url });
  else state.tab = await chrome.tabs.create({ url, active: false });
  await loaded(state.tab.id);
  const [res] = await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, func: fn, args });
  return res?.result;
}

// Waits (in the page) for the check-ins table and returns its rows' cells.
async function totalpassPage() {
  for (let i = 0; i < 40; i++) {
    const trs = [...document.querySelectorAll("main table tbody tr")];
    if (trs.length) return { url: location.href, rows: trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.innerText.trim())) };
    if (/no (hay|se encontraron)|sin (resultados|check)/i.test(document.querySelector("main")?.innerText ?? "") && i > 6) break;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return { url: location.href, rows: [] };
}

async function readTotalpass(from, to) {
  const state = {};
  try {
    const rows = []; let prev = "";
    for (let page = 1; page <= 30; page++) {
      // The portal names the range backwards: startDate is the end, endDate the start.
      const url = `https://booking.totalpass.com/mx/check-ins?period=custom_period&tab=1&startDate=${to}&endDate=${from}${page > 1 ? `&page=${page}` : ""}`;
      const res = await inTab(state, url, totalpassPage);
      if (!res || !/\/check-ins/.test(res.url)) throw new NotLoggedIn();
      const key = JSON.stringify(res.rows);
      if (!res.rows.length || key === prev) break;
      prev = key;
      for (const c of res.rows) {
        const when = dateTime(c[0]);
        if (!when || !/validad/i.test(c[4] ?? "")) continue;
        rows.push({ ...when, name: (c[1] ?? "").split("\n")[0].replace(CURP, "").trim() || null });
      }
    }
    return rows;
  } finally {
    if (state.tab) chrome.tabs.remove(state.tab.id).catch(() => {});
  }
}

async function wellhubText() {
  for (let i = 0; i < 40; i++) {
    if (document.body.innerText.includes("Check-ins per day")) { await new Promise((ok) => setTimeout(ok, 1500)); return { url: location.href, text: document.body.innerText }; }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return { url: location.href, text: "" };
}

async function readWellhub(from, to) {
  const state = {};
  try {
    const rows = [];
    for (const month of [...new Set([from.slice(0, 7), to.slice(0, 7)])]) {
      const res = await inTab(state, `https://partners.gympass.com/new/checkins/${WELLHUB_GYM}/month/${month}`, wellhubText);
      const days = res && wellhubDays(res.text, month.slice(0, 4));
      if (!days) throw new NotLoggedIn();
      // Wellhub says how many, not who: one unnamed check-in each.
      for (const d of days) if (d.date >= from && d.date <= to) for (let k = 0; k < d.count; k++) rows.push({ date: d.date, name: null });
    }
    return rows;
  } finally {
    if (state.tab) chrome.tabs.remove(state.tab.id).catch(() => {});
  }
}

const READERS = { fitpass: readFitpass, totalpass: readTotalpass, wellhub: readWellhub };

// Reads every platform and posts each one; one failing does not stop the others.
async function syncPlatforms(from, to) {
  const { token, base } = await chrome.storage.local.get(["token", "base"]);
  if (!token) return { ok: false, error: "Falta el token de Slou." };
  const post = (body) => fetch(`${base || DEFAULT_BASE}/api/fitune/platform-checkins`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const result = {};
  for (const [platform, read] of Object.entries(READERS)) {
    try {
      const rows = await read(from, to);
      const r = await post({ platform, from, to, rows });
      result[platform] = r.status === 200 ? { ok: true, rows: rows.length, matched: r.body?.matched } : { ok: false, error: r.body?.error ?? `HTTP ${r.status}` };
    } catch (e) {
      const error = e instanceof NotLoggedIn ? "not_logged_in" : String(e?.message ?? e).slice(0, 200);
      result[platform] = { ok: false, error };
      await post({ platform, from, to, error }).catch(() => {});
    }
  }
  await chrome.storage.local.set({ platformsStatus: { at: new Date().toISOString(), from, to, result } });
  return { ok: Object.values(result).every((x) => x.ok), from, to, result };
}

if (typeof module !== "undefined") module.exports = { platformsDue, fitpassLists, fitpassNames, wellhubDays, parseCsv, dateTime, CURP };
