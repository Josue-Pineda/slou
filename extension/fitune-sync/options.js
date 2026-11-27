const $ = (id) => document.getElementById(id);

function show(s) {
  if (!s || s.skipped) return;
  const when = new Date(s.at ?? Date.now()).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
  $("status").className = s.ok ? "" : "bad";
  $("status").textContent = s.ok
    ? `Última vez: ${when}\n${s.classes} clases, ${s.rows} reservas${s.cancelled ? `, ${s.cancelled} canceladas` : ""}.${s.issues?.length ? `\nAvisos: ${s.issues.slice(0, 3).join("; ")}` : ""}${s.note ? `\n${s.note}` : ""}`
    : `Última vez: ${when}\n${s.error}`;
}

const NAMES = { fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub" };
const ERRORS = { not_logged_in: "inicia sesión en su portal en Chrome", empty_report: "el portal respondió vacío" };
function showPlatforms(s) {
  if (!s?.result) { if (s?.error) { $("pstatus").className = "bad"; $("pstatus").textContent = s.error; } return; }
  const when = new Date(s.at ?? Date.now()).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" });
  $("pstatus").className = Object.values(s.result).every((x) => x.ok) ? "" : "bad";
  $("pstatus").textContent = `Última vez: ${when} (${s.from} a ${s.to})\n` + Object.entries(s.result)
    .map(([k, x]) => `${NAMES[k]}: ${x.ok ? `${x.rows} check-ins` : ERRORS[x.error] ?? x.error}`).join("\n");
}

chrome.storage.local.get(["token", "base", "status", "platformsStatus"]).then(({ token, base, status, platformsStatus }) => {
  $("token").value = token ?? "";
  $("base").value = base ?? "";
  show(status);
  showPlatforms(platformsStatus);
});

$("platforms").onclick = async () => {
  $("pstatus").className = "";
  $("pstatus").textContent = "Leyendo los portales… (puede tardar unos minutos)";
  showPlatforms(await chrome.runtime.sendMessage({ type: "sync-platforms" }));
};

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

$("calendar").onclick = async () => {
  const button = $("calendar"), status = $("calendar-status");
  button.disabled = true;
  status.textContent = "Leyendo el calendario de Fitune…";
  try {
    const r = await chrome.runtime.sendMessage({ type: "review-calendar" });
    status.textContent = r.error ?? `Revisión guardada en Clases → Horario semanal (${r.events} fichas).`;
  } catch {
    status.textContent = "No se pudo leer el calendario. Revisa la sesión de Fitune e inténtalo de nuevo.";
  } finally {
    button.disabled = false;
  }
};
