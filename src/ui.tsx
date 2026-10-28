import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, type Member, type User } from "./api";
import { Logo } from "./LoyaltyCard";
import { enablePush, PUSH_WHY } from "./push";

// ---------- toasts ----------
// A toast can carry one action ("Deshacer"); it then stays a little longer.
type ToastAction = { label: string; run: () => void };
type Toast = { id: number; text: string; tone: "ok" | "error"; action?: ToastAction };
type Push = (text: string, tone?: Toast["tone"], action?: ToastAction) => void;
const ToastCtx = createContext<Push>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const drop = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback<Push>((text, tone = "ok", action) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone, action }]);
    setTimeout(() => drop(id), action ? 7000 : tone === "error" ? 6000 : 3000);
  }, [drop]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span>{t.text}</span>
            {t.action ? <button className="toast-action" onClick={() => { drop(t.id); t.action!.run(); }}>{t.action.label}</button> : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- empty & loading states ----------
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children ? <p className="muted">{children}</p> : null}
    </div>
  );
}

export const Loading = ({ text = "Cargando…" }: { text?: string }) => <p className="loading muted">{text}</p>;

// ---------- work-area chrome (reception & admin) ----------
// Quick actions, behind the floating button at the bottom left of every work
// screen. The side menu holds places; this holds the things done many times a day.
export const QUICK = [
  { href: "/staff", label: "Nueva venta", icon: "🛒", main: true },
  { href: "/staff/clases", label: "Registrar clases", icon: "🧘", main: true },
  { href: "/admin/pagos", label: "Pagar maestras", icon: "💸", admin: true },
  { href: "/admin/finanzas/gastos", label: "Registrar gasto", icon: "🧾", admin: true },
  { href: "/admin/finanzas/ingresos", label: "Registrar ingreso", icon: "💰", admin: true },
  { href: "/staff/mensajes", label: "Seguimiento", icon: "💬" },
];

// Who is signed in, for the avatar; App sets it once per load.
let signedIn: User | null = null;
export const setSignedIn = (u: User | null) => { signedIn = u; };
const initials = (u: User) => ((u.firstName?.[0] ?? u.email[0] ?? "") + (u.lastName?.[0] ?? "")).toUpperCase();

function Avatar({ u, size = 36 }: { u: User; size?: number }) {
  const [broken, setBroken] = useState(false);
  return u.photoUrl && !broken
    ? <img className="avatar-img" src={u.photoUrl} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className="avatar-initials" style={{ width: size, height: size, fontSize: size * 0.4 }}>{initials(u)}</span>;
}

// The circle at the top right: account, team (admin) and sign out.
function ProfileMenu({ onLogout }: { onLogout?: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ firstName: signedIn?.firstName ?? "", lastName: signedIn?.lastName ?? "" });
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const u = signedIn;
  if (!u) return null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/staff/me", { method: "PATCH", body: form });
      location.reload();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const fullName = [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;
  // Subscribes this device and sends one push right away, to check it arrives.
  const testPush = async () => {
    try {
      const why = await enablePush();
      if (why) return setError(PUSH_WHY[why] ?? why);
      const r = await api<{ sent: number }>("/me/push/test", { method: "POST" });
      setError(r.sent ? "Enviada: debe llegar en unos segundos." : "No se pudo enviar. Intenta de nuevo.");
    } catch (err) { setError(errorText(err)); }
  };
  return (
    <div className="profile-menu" ref={ref}>
      <button className="avatar-btn" aria-label="Mi cuenta" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)}><Avatar u={u} /></button>
      {open ? (
        <div className="profile-pop" role="menu">
          <div className="profile-head">
            <Avatar u={u} size={48} />
            <div><strong>{fullName}</strong><span className="muted block small">{u.email}</span><span className="tag">{u.role === "admin" ? "Administración" : "Front Desk"}</span></div>
          </div>
          {editing ? (
            <form className="profile-form" onSubmit={save}>
              <label><span className="tag">Nombre</span><input required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></label>
              <label><span className="tag">Apellido</span><input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></label>
              {error ? <p className="error">{error}</p> : null}
              <div className="head-actions"><button type="submit" className="primary small">Guardar</button><button type="button" className="link" onClick={() => setEditing(false)}>Cancelar</button></div>
            </form>
          ) : (
            <>
              <button role="menuitem" className="profile-item" onClick={() => setEditing(true)}>Editar mi nombre</button>
              {u.role === "admin" ? <a role="menuitem" className="profile-item" href="/admin/equipo">Equipo y accesos</a> : null}
              <button role="menuitem" className="profile-item" onClick={testPush}>Probar notificaciones aquí</button>
              {onLogout ? <button role="menuitem" className="profile-item danger-text" onClick={onLogout}>Cerrar sesión</button> : null}
            </>
          )}
          {!editing && error ? <p className="muted small profile-note">{error}</p> : null}
          <p className="muted small profile-note">La foto viene de tu cuenta de Google.</p>
        </div>
      ) : null}
    </div>
  );
}
// The floating "+" at the bottom left: opens the quick actions from any screen,
// so a sale can be started without going back to Inicio.
function QuickFab() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const isAdmin = signedIn?.role === "admin";
  const here = location.pathname.replace(/\/$/, "") || "/";
  const items = QUICK.filter((q) => isAdmin || !q.admin);
  // On the sale screen itself the button would only cover it: the menu has the rest.
  if (here === "/staff") return null;
  return (
    <div className={open ? "quick-fab open" : "quick-fab"} ref={ref}>
      {open ? (
        <nav className="quick-pop" aria-label="Accesos rápidos">
          {items.map((q) => (
            <a key={q.href} href={q.href} className={q.main ? "quick-item main" : "quick-item"} aria-current={here === q.href ? "page" : undefined}>
              <span aria-hidden="true">{q.icon}</span>{q.label}
            </a>
          ))}
        </nav>
      ) : null}
      <button className="fab-btn" aria-label={open ? "Cerrar accesos rápidos" : "Accesos rápidos: nueva venta y más"} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? "×" : "+"}</span><span className="fab-text">{open ? "Cerrar" : "Nueva venta"}</span>
      </button>
    </div>
  );
}

// A side menu grouped by section, like Fitune: fixed on a computer and an iPad
// in landscape, a drawer behind ☰ on narrower screens.
export interface NavItem { href: string; label: string; section: string }

// One icon per menu section, the same family as the quick-access button.
const SECTION_ICON: Record<string, string> = {
  "Front Desk": "🛒", Clases: "🧘", Clientas: "👥", "Nómina": "💸", Tienda: "🛍️", Finanzas: "💰", Reportes: "📊",
};

// Pages reached from the profile menu, not the side menu: their name for the top bar.
const OFF_MENU: Record<string, string> = { "/admin/equipo": "Equipo y accesos" };

// The item that owns the current page: exact match or the longest prefix. The
// two area roots (Inicio, Nueva venta) only own themselves.
function activeItem(nav: NavItem[]) {
  const here = location.pathname.replace(/\/$/, "") || "/";
  return nav.filter((n) => here === n.href || (n.href !== "/admin" && n.href !== "/staff" && here.startsWith(`${n.href}/`))).sort((a, b) => b.href.length - a.href.length)[0];
}

export function WorkBar({ title, user, nav, onLogout }: { title: string; user: string; nav: NavItem[]; onLogout?: () => void }) {
  const current = activeItem(nav);
  const [open, setOpen] = useState(false);
  // The link just tapped, highlighted at once while the next page loads.
  const [going, setGoing] = useState<string | null>(null);
  const home = nav.some((n) => n.href === "/admin") ? "/admin" : "/staff";
  const sections = [...new Set(nav.map((n) => n.section))];
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <>
      <header className="topbar">
        <button className="menu-btn" aria-label="Abrir menú" aria-expanded={open} onClick={() => setOpen(true)}>☰</button>
        <a href={home} className="workbar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        <span className="topbar-here">{current?.label ?? OFF_MENU[location.pathname] ?? ""}</span>
        <ProfileMenu onLogout={onLogout} />
      </header>
      {open ? <div className="sidebar-scrim" onClick={() => setOpen(false)} /> : null}
      <aside className={open ? "sidebar open" : "sidebar"} aria-label="Menú">
        <a href={home} className="sidebar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        <nav className="sidebar-nav">
          {sections.map((sec) => (
            <div key={sec || "top"} className={current?.section === sec && sec ? "side-section here" : "side-section"} role={sec ? "group" : undefined} aria-label={sec || undefined}>
              {sec ? <span className="side-title"><span className="side-icon" aria-hidden="true">{SECTION_ICON[sec] ?? "•"}</span>{sec}</span> : null}
              {nav.filter((n) => n.section === sec).map((n) => (
                <a key={n.href} href={n.href}
                  className={`side-link${sec ? "" : " top"}${current?.href === n.href ? " on" : ""}${going === n.href ? " going" : ""}`}
                  aria-current={current?.href === n.href ? "page" : undefined}
                  onClick={() => { setGoing(n.href); setOpen(false); }}>
                  {sec ? null : <span className="side-icon" aria-hidden="true">🏠</span>}{n.label}
                </a>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <QuickFab />
    </>
  );
}

// One place per screen, by section. Nómina holds everything about paying
// teachers (week, month and timetable); its totals feed Finanzas as "Sueldos".
export const staffNav = (isAdmin: boolean): NavItem[] => [
  ...(isAdmin ? [{ href: "/admin", label: "Inicio", section: "" }] : []),
  { href: "/staff", label: "Nueva venta", section: "Front Desk" },
  { href: "/staff/hoy", label: "Ventas del día", section: "Front Desk" },
  { href: "/staff/clases", label: "Clases y reservas", section: "Clases" },
  ...(isAdmin ? [{ href: "/admin/reservas", label: "Reglas de reserva", section: "Clases" }] : []),
  { href: isAdmin ? "/admin/clientas" : "/staff/clientas", label: "Clientas", section: "Clientas" },
  { href: "/staff/mensajes", label: "Seguimiento", section: "Clientas" },
  ...(isAdmin
    ? [
        { href: "/admin/pagos", label: "Semana", section: "Nómina" },
        { href: "/admin/finanzas/maestras", label: "Mes", section: "Nómina" },
        { href: "/admin/horario", label: "Horario semanal", section: "Nómina" },
      ]
    : []),
  { href: "/staff/productos", label: "Productos y paquetes", section: "Tienda" },
  { href: "/staff/inventario", label: "Inventario", section: "Tienda" },
  ...(isAdmin
    ? [
        { href: "/admin/finanzas", label: "Resumen del mes", section: "Finanzas" },
        { href: "/admin/finanzas/ingresos", label: "Ingresos", section: "Finanzas" },
        { href: "/admin/finanzas/gastos", label: "Gastos", section: "Finanzas" },
        { href: "/admin/finanzas/plataformas", label: "Cuadre de plataformas", section: "Finanzas" },
        { href: "/admin/finanzas/facturas", label: "Facturas", section: "Finanzas" },
      ]
    : []),
  { href: "/staff/reportes", label: "Reporte de ventas", section: "Reportes" },
  ...(isAdmin ? [{ href: "/admin/ventas", label: "Estadísticas", section: "Reportes" }] : []),
];

// ---------- debounced search with explicit states ----------
export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function MemberSearch({ onPick, autoFocus = false }: { onPick: (m: Member) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const [state, setState] = useState<{ status: "idle" | "loading" | "done" | "error"; results: Member[]; for: string; error?: string }>({ status: "idle", results: [], for: "" });
  const seq = useRef(0);

  useEffect(() => {
    if (query.length < 2) return setState({ status: "idle", results: [], for: "" });
    const n = ++seq.current;
    setState((s) => ({ ...s, status: "loading" }));
    api<{ members: Member[] }>(`/staff/search?q=${encodeURIComponent(query)}`)
      .then((r) => n === seq.current && setState({ status: "done", results: r.members, for: query }))
      .catch((e) => n === seq.current && setState({ status: "error", results: [], for: query, error: errorText(e) }));
  }, [query]);

  return (
    <div className="member-search">
      <input
        type="search"
        autoFocus={autoFocus}
        placeholder="Nombre, teléfono o correo"
        aria-label="Buscar clienta"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {state.status === "idle" ? <p className="muted hint">Escribe al menos 2 letras, o los últimos 4 dígitos del teléfono.</p> : null}
      {state.status === "loading" ? <Loading text="Buscando…" /> : null}
      {state.status === "error" ? <p className="error">{state.error}</p> : null}
      {state.status === "done" && state.results.length === 0 ? (
        <Empty title={`No encontramos a nadie con “${state.for}”`}>
          Revisa cómo se escribe o prueba con su teléfono. Si no tiene tarjeta, puede crearla escaneando el QR del Front Desk.
        </Empty>
      ) : null}
      {state.results.length > 0 ? (
        <ul className="results">
          {state.results.map((m) => (
            <li key={m.id}>
              <button className="result" onClick={() => onPick(m)}>
                <span className="avatar sm">{(m.name ?? m.email)[0]?.toUpperCase()}</span>
                <span className="result-main">
                  <strong>{m.name ?? "Sin nombre"}</strong>
                  <span className="muted">{m.phoneLast4 ? `Tel. ···${m.phoneLast4}` : m.email}</span>
                </span>
                <span className="result-side">
                  {m.card.rewardsAvailable > 0 ? <span className="chip reward">Premio</span> : null}
                  <span className="muted">{m.card.progress}/{m.card.stampsPerReward}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// ---------- modal ----------
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="link" onClick={onClose}>Cerrar</button>
        </div>
        {children}
      </div>
    </div>
  );
}

// Re-runs `load` whenever the screen comes back into view: the browser's Back
// button can restore a page from its cache (pageshow.persisted) and a tab or
// app switch leaves it hidden, so pending items would otherwise show stale
// state after the action was done somewhere else.
export function useRefreshOnReturn(load: () => void) {
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) ref.current(); };
    const onVisible = () => { if (document.visibilityState === "visible") ref.current(); };
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
