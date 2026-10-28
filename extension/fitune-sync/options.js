const $ = (id) => document.getElementById(id);

function show(s) {
  if (!s) return;
  const when = new Date(s.at).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
  $("status").className = s.ok ? "" : "bad";
  $("status").textContent = s.ok
    ? `Última vez: ${when}\n${s.classes} clases, ${s.rows} reservas${s.cancelled ? `, ${s.cancelled} canceladas` : ""}.${s.issues?.length ? `\nAvisos: ${s.issues.slice(0, 3).join("; ")}` : ""}`
    : `Última vez: ${when}\n${s.error}`;
}

chrome.storage.local.get(["token", "base", "status"]).then(({ token, base, status }) => {
  $("token").value = token ?? "";
  $("base").value = base ?? "";
  show(status);
});

$("save").onclick = async () => {
  await chrome.storage.local.set({ token: $("token").value.trim(), base: $("base").value.trim().replace(/\/$/, "") });
  $("status").className = "";
  $("status").textContent = "Guardado.";
};

$("now").onclick = async () => {
  $("status").className = "";
  $("status").textContent = "Sincronizando… (puede tardar un minuto)";
  show(await chrome.runtime.sendMessage({ type: "sync-now" }));
};
