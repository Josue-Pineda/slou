// Usage: npm run dev (another terminal), then node scripts/vt-test.mjs [width]. Needs Google Chrome.
// Drives headless Chrome over CDP: signs in locally, clicks through the work
// area and records whether each page change ran a view transition.
import { spawn } from "node:child_process";
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--remote-debugging-port=9333", "--user-data-dir=/tmp/slou-vt-profile", "--window-size=1280,900", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40; i++) { try { targets = await (await fetch("http://127.0.0.1:9333/json")).json(); break; } catch { await sleep(250); } }
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) logs.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") logs.push("EXC " + m.params.exceptionDetails.exception?.description);
  if (m.method === "Log.entryAdded") logs.push("LOG " + m.params.entry.text);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
const width = Number(process.argv[2] ?? 1280);
await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
await send("Page.navigate", { url: "http://localhost:5173/staff/hoy" }); await sleep(1500);
await ev(`fetch('/api/auth/dev',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@slou.test'})}).then(r=>r.status)`);
await send("Page.navigate", { url: "http://localhost:5173/admin" }); await sleep(2500);
const result = await ev(`(async () => {
  window.__marker = 1; const vt = [];
  const orig = document.startViewTransition.bind(document);
  document.startViewTransition = (cb) => { const t = orig(cb); t.ready.then(() => vt.push('ok'), (e) => vt.push('skip:' + e.message)); return t; };
  const out = [];
  const hrefs = [...document.querySelectorAll('.sidebar a.side-link, .bottom-nav a.bottom-link')].map((a) => a.getAttribute('href'));
  for (const href of [...new Set(hrefs)]) {
    const a = document.querySelector('a[href="' + href + '"]'); if (!a) continue;
    a.click(); await new Promise((r) => setTimeout(r, 900));
    out.push(location.pathname + ' marker=' + window.__marker + ' focus=' + document.activeElement.tagName);
  }
  history.back(); await new Promise((r) => setTimeout(r, 900));
  out.push('back→' + location.pathname + ' dir-cleared=' + !document.documentElement.dataset.nav);
  // Switch pill: Reportes period
  document.querySelector('a[href="/staff/reportes"]')?.click(); await new Promise((r) => setTimeout(r, 1500));
  const b = [...document.querySelectorAll('.seg button')].find((x) => x.textContent === '7 días');
  b?.click(); await new Promise((r) => setTimeout(r, 60));
  out.push('pill-during=' + !!document.querySelector('.seg-pill')); await new Promise((r) => setTimeout(r, 400));
  out.push('pill-after=' + !!document.querySelector('.seg-pill') + ' on=' + document.querySelector('.seg button.on')?.textContent);
  return { out, vt };
})()`);
console.log(JSON.stringify(result, null, 1));
console.log("console:", JSON.stringify(logs.slice(0, 10)));
ws.close(); chrome.kill();
