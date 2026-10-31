import { useEffect, useState } from "react";
import { api, errorText, type User } from "./api";
import { Loading, staffNav, useToast, WorkBar } from "./ui";

// Clases → Reglas de reserva: what clients can do from the app.
interface S { clientBooking: boolean; cancelHours: number; bookingDays: number; weeklyLimit: number; waiverText: string; reminderHours: number }

export default function BookingSettings({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<S | null>(null);
  const [saved, setSaved] = useState<S | null>(null);
  useEffect(() => { api<S>("/admin/booking-settings").then((r) => { setS(r); setSaved(r); }).catch((e) => toast(errorText(e), "error")); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (next: S, msg = "Reglas guardadas") => {
    try { const r = await api<S>("/admin/booking-settings", { method: "PUT", body: next }); setS(r); setSaved(r); toast(msg); }
    catch (e) { toast(errorText(e), "error"); }
  };
  const dirty = s && saved && JSON.stringify(s) !== JSON.stringify(saved);
  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head"><h1>Reglas de reserva</h1></div>
      {!s ? <Loading /> : (
        <>
          <section className={s.clientBooking ? "panel booking-switch on" : "panel booking-switch"}>
            <div>
              <h2>{s.clientBooking ? "Las clientas reservan desde la app" : "Solo recepción reserva"}</h2>
              <p className="muted">{s.clientBooking
                ? "Ven el calendario, reservan un lugar y cancelan desde su app. Mientras Fitune siga abierto, revisa que una clase no se llene en los dos lados."
                : "Front Desk aparta lugares desde Clases y reservas → Reservas. Abre la app a las clientas cuando dejen de reservar en Fitune."}</p>
            </div>
            <button className={s.clientBooking ? "secondary" : "primary"} onClick={() => save({ ...s, clientBooking: !s.clientBooking }, s.clientBooking ? "Reservas en la app cerradas" : "Reservas en la app abiertas")}>
              {s.clientBooking ? "Cerrar reservas en la app" : "Abrir reservas en la app"}
            </button>
          </section>
          <form className="panel product-form" onSubmit={(e) => { e.preventDefault(); save(s); }}>
            <div className="form-row">
              <label><span className="tag">Cancelar sin costo hasta</span><span className="input-suffix"><input type="number" min={0} max={72} value={s.cancelHours} onChange={(e) => setS({ ...s, cancelHours: Number(e.target.value) })} /> horas antes</span></label>
              <label><span className="tag">El calendario abre</span><span className="input-suffix"><input type="number" min={1} max={60} value={s.bookingDays} onChange={(e) => setS({ ...s, bookingDays: Number(e.target.value) })} /> días adelante</span></label>
              <label><span className="tag">Recordatorio por notificación</span><span className="input-suffix"><input type="number" min={1} max={24} value={s.reminderHours} onChange={(e) => setS({ ...s, reminderHours: Number(e.target.value) })} /> horas antes</span></label>
              <label><span className="tag">Máximo de clases por semana</span><span className="input-suffix"><input type="number" min={0} max={21} value={s.weeklyLimit} onChange={(e) => setS({ ...s, weeklyLimit: Number(e.target.value) })} /> (0 = sin límite)</span></label>
            </div>
            <label><span className="tag">Deslinde que firma en su primera reserva</span>
              <textarea className="msg-text" rows={5} value={s.waiverText} onChange={(e) => setS({ ...s, waiverText: e.target.value })} />
            </label>
            <p className="muted hint">Cancelar tarde descuenta la clase del paquete. Si alguien cancela, la primera de la lista de espera ocupa el lugar automáticamente. Las clases que nadie marcó como "Llegó" quedan como "No llegó" al registrar la clase.</p>
            <button type="submit" className="primary" disabled={!dirty}>Guardar reglas</button>
          </form>
          <p className="muted hint">El nombre de cada clase y sus lugares por plataforma (Fitpass, TotalPass, Wellhub) se ponen en Clases → Horario semanal, con el botón de ajustes de cada clase.</p>
        </>
      )}
    </main>
  );
}
