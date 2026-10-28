// Passes the background's request to hook.js (which runs in the page itself) and
// returns its answer. Content scripts cannot reach the page's objects directly.
chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  if (msg?.type !== "collect") return;
  const id = crypto.randomUUID();
  const done = (data) => { window.removeEventListener("message", on); clearTimeout(timer); send(data); };
  const on = (e) => { if (e.source === window && e.data?.slouFitune === "result" && e.data.id === id) done(e.data); };
  const timer = setTimeout(() => done({ error: "timeout" }), 150_000);
  window.addEventListener("message", on);
  window.postMessage({ slouFitune: "collect", id, days: msg.days }, location.origin);
  return true;
});
