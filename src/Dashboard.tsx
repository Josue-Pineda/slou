import { useState } from "react";
import { type User } from "./api";
import ClassAnalysis from "./ClassAnalysis";
import ClassStats from "./ClassStats";
import Retention from "./Retention";
import { staffNav, WorkBar } from "./ui";

// Estadísticas: classes (attendance and First Time), reservations (occupancy
// vs who came) and retention. Counter
// sales live in Reportes → Ventas por periodo.
export default function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [days, setDays] = useState(30);
  const [view, setView] = useState<"classes" | "reservations" | "retention">(() => {
    const ver = new URLSearchParams(location.search).get("ver");
    return ver === "retencion" ? "retention" : ver === "reservas" ? "reservations" : "classes";
  });

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Estadísticas</h1>
        <div className="seg compact" role="radiogroup" aria-label="Qué ver">
          {([["classes", "Clases"], ["reservations", "Reservas"], ["retention", "Retención"]] as const).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={view === v} className={view === v ? "on" : ""} onClick={() => { setView(v); history.replaceState(history.state, "", v === "retention" ? "?ver=retencion" : v === "reservations" ? "?ver=reservas" : location.pathname); }}>{label}</button>
          ))}
        </div>
        {view !== "retention" ? <div className="seg compact" role="radiogroup" aria-label="Periodo">
          {[7, 30, 90].map((n) => (
            <button key={n} role="radio" aria-checked={days === n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{n} días</button>
          ))}
        </div> : null}
      </div>
      {view === "classes" ? <ClassStats days={days} /> : view === "reservations" ? <ClassAnalysis days={days} /> : <Retention />}
    </main>
  );
}
