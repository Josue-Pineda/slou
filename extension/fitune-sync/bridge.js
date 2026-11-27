// Passes the background's request to hook.js (which runs in the page itself) and
// returns its answer. Content scripts cannot reach the page's objects directly.
chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  if (!["collect", "sales", "calendar-review"].includes(msg?.type)) return;
  const id = crypto.randomUUID();
  const done = (data) => { window.removeEventListener("message", on); clearTimeout(timer); send(data); };
  const on = (e) => { if (e.source === window && e.data?.slouFitune === "result" && e.data.id === id) done(e.data); };
  const timer = setTimeout(() => done({ error: "timeout" }), 150_000);
  window.addEventListener("message", on);
  window.postMessage({ slouFitune: msg.type, id, days: msg.days, from: msg.from, to: msg.to }, location.origin);
  return true;
});
