import { useState } from "react";
import { api, errorText } from "./api";
export default function KioskSetup() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const open = async () => { setBusy(true); setError(""); try { await api("/staff/kiosk", { method: "POST", body: JSON.stringify({}) }); location.replace("/kiosco"); } catch(e) { setError(errorText(e)); setBusy(false); } };
  return <main className="center"><section className="panel"><h1>Kiosco de check-in</h1><p>Las clientas buscan su nombre y confirman su reserva de hoy. No se muestran teléfonos, saldos ni datos de salud.</p><p>Al activarlo se cierra tu sesión en este dispositivo. Para volver a administración deberás entrar de nuevo. El kiosco dura hasta 12 horas.</p><button className="btn primary" disabled={busy} onClick={open}>{busy ? "Abriendo…" : "Activar kiosco"}</button><a className="btn" href="/staff/clases">Volver a clases</a>{error && <p role="alert">{error}</p>}</section></main>;
}
