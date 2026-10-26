import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, type Member } from "./api";
import { Logo } from "./LoyaltyCard";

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
// A side menu grouped by section, like Fitune: fixed on a computer and an iPad
// in landscape, a drawer behind ☰ on narrower screens.
export interface NavItem { href: string; label: string; section: string }

// The item that owns the current page: exact match or the longest prefix.
function activeItem(nav: NavItem[]) {
  const here = location.pathname.replace(/\/$/, "") || "/";
  return nav.filter((n) => here === n.href || here.startsWith(`${n.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];
}

export function WorkBar({ title, user, nav, onLogout }: { title: string; user: string; nav: NavItem[]; onLogout?: () => void }) {
  const current = activeItem(nav);
  const [open, setOpen] = useState(false);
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
        <span className="topbar-here">{current?.label ?? ""}</span>
      </header>
      {open ? <div className="sidebar-scrim" onClick={() => setOpen(false)} /> : null}
      <aside className={open ? "sidebar open" : "sidebar"} aria-label="Menú">
        <a href={home} className="sidebar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        <nav className="sidebar-nav">
          {sections.map((sec) => (
            <div key={sec || "top"} className="side-section">
              {sec ? <span className="side-title">{sec}</span> : null}
              {nav.filter((n) => n.section === sec).map((n) => (
                <a key={n.href} href={n.href} className={current?.href === n.href ? "side-link on" : "side-link"} aria-current={current?.href === n.href ? "page" : undefined}>{n.label}</a>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="tag who">{title} · {user}</span>
          {onLogout ? <button className="link" onClick={onLogout}>Salir</button> : null}
        </div>
      </aside>
    </>
  );
}

// One place per screen. Nómina holds everything about paying teachers (week,
// month and timetable); its totals feed Finanzas as "Sueldos".
export const staffNav = (isAdmin: boolean): NavItem[] => [
  ...(isAdmin ? [{ href: "/admin", label: "Inicio", section: "" }] : []),
  { href: "/staff", label: "Nueva venta", section: "Mostrador" },
  { href: "/staff/hoy", label: "Ventas del día", section: "Mostrador" },
  { href: "/staff/clases", label: "Registrar clases", section: "Mostrador" },
  { href: isAdmin ? "/admin/clientas" : "/staff/clientas", label: "Clientas", section: "Clientas" },
  { href: "/staff/mensajes", label: "Seguimiento", section: "Clientas" },
  ...(isAdmin
    ? [
        { href: "/admin/pagos", label: "Pago semanal", section: "Nómina" },
        { href: "/admin/finanzas/maestras", label: "Mes por maestra", section: "Nómina" },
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
        { href: "/admin/ventas", label: "Estadísticas", section: "Reportes" },
      ]
    : []),
  { href: "/staff/reportes", label: "Reporte de tienda", section: "Reportes" },
  ...(isAdmin ? [{ href: "/admin/equipo", label: "Equipo", section: "Ajustes" }] : []),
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
          Revisa cómo se escribe o prueba con su teléfono. Si no tiene tarjeta, puede crearla escaneando el QR del mostrador.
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
