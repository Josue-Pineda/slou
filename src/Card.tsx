import { useState } from "react";
import { api, type User } from "./api";
import { BookTab, MyClassesTab, ScheduleLoading, useSchedule, type ScheduleClass } from "./Book";
import { BuyPanel, useForSale } from "./Buy";
import { ClientHome, useMyStats } from "./ClientHome";
import { PilatesCalendarIcon, ReformerIcon } from "./PilatesIcons";

// The customer's account on the web: Inicio, Reservar, and Mis clases.
export const CUSTOMER_HOME = "/cuenta";

export default function CardPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  // "?tab=clases" opens Mis clases; "?tab=reservar" opens Reservar; default opens Inicio.
  const [tab, setTab] = useState<"home" | "book" | "mine">(() => {
    const t = new URLSearchParams(location.search).get("tab");
    return t === "clases" ? "mine" : t === "reservar" ? "book" : "home";
  });
  const [pickedClass, setPickedClass] = useState<ScheduleClass | null>(null);
  const sched = useSchedule();
  const forSale = useForSale();
  const stats = useMyStats();

  const reloadAll = () => {
    sched.load();
    stats.load();
    forSale.load();
  };

  const deleteAccount = async () => {
    if (!confirm("¿Borrar tu cuenta? Perderás tus reservas.")) return;
    await api("/me", { method: "DELETE" });
    location.replace("/sitio");
  };

  const first = user.firstName?.split(" ")[0];

  return (
    <main className="page">
      {first ? <h1 className="hello">Hola, {first}</h1> : <h1 className="hello">Tu cuenta SLOU</h1>}
      <nav className="app-tabs" role="tablist" aria-label="Secciones">
        {([
          ["home", "Inicio"],
          ["book", "Reservar"],
          ["mine", "Mis clases"],
        ] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); reloadAll(); }}>
            {k === "home" ? <ReformerIcon size={20} /> : <PilatesCalendarIcon size={20} />}
            {label}
            {k === "mine" && sched.data?.bookings.length ? <span className="badge">{sched.data.bookings.length}</span> : null}
          </button>
        ))}
      </nav>
      {sched.data ? (
        tab === "home" ? (
          <ClientHome
            user={user}
            s={sched.data}
            stats={stats.data}
            forSale={forSale.data}
            onGoBook={() => setTab("book")}
            onPickClass={(k) => { setPickedClass(k); setTab("book"); }}
            onGoalChanged={(goal) => stats.setData((prev) => (prev ? { ...prev, weeklyGoal: goal } : prev))}
          />
        ) : tab === "book" ? (
          <BookTab s={sched.data} reload={reloadAll} forSale={forSale.data} initialOpen={pickedClass} onClearInitial={() => setPickedClass(null)} />
        ) : (
          <MyClassesTab s={sched.data} reload={reloadAll} />
        )
      ) : sched.error ? (
        <p className="error" role="alert">{sched.error}</p>
      ) : (
        <ScheduleLoading />
      )}
      <BuyPanel onBought={reloadAll} data={forSale.data} />
      <nav className="links" aria-label="Cuenta">
        <a href="/sitio">Sitio de SLOU</a>
        <button className="link" onClick={onLogout}>Salir</button>
        <button className="link danger" onClick={deleteAccount}>Borrar cuenta</button>
        <a href="/privacidad">Privacidad</a>
      </nav>
    </main>
  );
}
