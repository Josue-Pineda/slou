import { useState } from "react";
import { api, type User } from "./api";
import { BookTab, MyClassesTab, ScheduleLoading, useSchedule } from "./Book";
import { BuyPanel } from "./Buy";
import { PilatesCalendarIcon } from "./PilatesIcons";

// The customer's account on the web: book and see her classes. The website
// (/sitio) and the iOS app are where customers start; "/" is the studio's door.
export const CUSTOMER_HOME = "/cuenta";

export default function CardPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  // Reservar | Mis clases. "?tab=clases" (a class reminder) opens on her classes.
  const [tab, setTab] = useState<"book" | "mine">(() => (new URLSearchParams(location.search).get("tab") === "clases" ? "mine" : "book"));
  const sched = useSchedule();

  const deleteAccount = async () => {
    if (!confirm("¿Borrar tu cuenta? Perderás tus reservas.")) return;
    await api("/me", { method: "DELETE" });
    location.replace("/sitio");
  };

  const first = user.firstName?.split(" ")[0];

  return (
    <main className="page">
      {first ? <p className="hello">Hola, {first}</p> : null}
      <nav className="app-tabs" role="tablist" aria-label="Secciones">
        {([["book", "Reservar"], ["mine", "Mis clases"]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); sched.load(); }}>
            <PilatesCalendarIcon size={20} />{label}{k === "mine" && sched.data?.bookings.length ? <span className="badge">{sched.data.bookings.length}</span> : null}
          </button>
        ))}
      </nav>
      {sched.data ? (tab === "book" ? <BookTab s={sched.data} reload={sched.load} /> : <MyClassesTab s={sched.data} reload={sched.load} />) : sched.error ? <p className="error">{sched.error}</p> : <ScheduleLoading />}
      <BuyPanel onBought={sched.load} />
      <nav className="links">
        <a href="/sitio">Sitio de SLOU</a>
        <button className="link" onClick={onLogout}>Salir</button>
        <button className="link danger" onClick={deleteAccount}>Borrar cuenta</button>
        <a href="/privacidad">Privacidad</a>
      </nav>
    </main>
  );
}
