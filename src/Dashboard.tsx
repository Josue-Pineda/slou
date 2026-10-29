import { useState } from "react";
import { type User } from "./api";
import ClassStats from "./ClassStats";
import Retention from "./Retention";
import { staffNav, WorkBar } from "./ui";

// Estadísticas: classes (attendance and First Time) and retention. Counter
// sales live in Reportes → Reporte de ventas.
export default function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [days, setDays] = useState(30);
  const [view, setView] = useState<"classes" | "retention">(() => (new URLSearchParams(location.search).get("ver") === "retencion" ? "retention" : "classes"));

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Estadísticas</h1>
        <div className="seg compact" role="radiogroup" aria-label="Qué ver">
          {([["classes", "Clases"], ["retention", "Retención"]] as const).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={view === v} className={view === v ? "on" : ""} onClick={() => { setView(v); history.replaceState(history.state, "", v === "retention" ? "?ver=retencion" : location.pathname); }}>{label}</button>
          ))}
        </div>
        {view === "classes" ? <div className="seg compact" role="radiogroup" aria-label="Periodo">
          {[7, 30, 90].map((n) => (
            <button key={n} role="radio" aria-checked={days === n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{n} días</button>
          ))}
        </div> : null}
      </div>
      {view === "classes" ? <ClassStats days={days} /> : <Retention />}
    </main>
  );
}
