import type { Config, User } from "./api";
import { Logo } from "./LoyaltyCard";

// A staff or admin Google account is not a customer and has no card: its home
// points to the work screens. A receptionist who buys smoothies registers her
// own card with the form, like any customer.
export default function StaffHome({ config, user, onLogout }: { config: Config; user: User; onLogout: () => void }) {
  return (
    <main className="page">
      <div className="pass">
        <header className="pass-head">
          <Logo name={config.studioName} />
        </header>
        <div className="pass-body login">
          <p className="tag">{user.role === "admin" ? "Administración" : "Recepción"} · {user.email}</p>
          <a className="button primary" href="/staff">Abrir escáner de recepción</a>
          {user.role === "admin" ? <a className="button" href="/admin">Administración</a> : null}
          <p className="muted small-note">Esta cuenta es para trabajar. Tu tarjeta de clienta se crea aparte, con el formulario.</p>
        </div>
      </div>
      <nav className="links">
        <button className="link" onClick={onLogout}>Salir</button>
      </nav>
    </main>
  );
}
