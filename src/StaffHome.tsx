import type { Config, User } from "./api";
import { Logo } from "./Logo";

// A staff or admin Google account is not a customer: its home points to the
// work screens. A receptionist who takes classes signs up on the website, like
// any customer.
export default function StaffHome({ config, user, onLogout }: { config: Config; user: User; onLogout: () => void }) {
  return (
    <main className="page">
      <div className="pass">
        <header className="pass-head">
          <Logo name={config.studioName} />
        </header>
        <div className="pass-body login">
          <p className="tag">{user.role === "admin" ? "Administración" : "Front Desk"} · {user.email}</p>
          <a className="button primary" href="/staff">Abrir Front Desk</a>
          {user.role === "admin" ? <a className="button" href="/admin">Administración</a> : null}
          <p className="muted small-note">Esta cuenta es para trabajar. Para reservar clases como clienta, crea tu cuenta en el sitio.</p>
        </div>
      </div>
      <nav className="links">
        <button className="link" onClick={onLogout}>Salir</button>
      </nav>
    </main>
  );
}
