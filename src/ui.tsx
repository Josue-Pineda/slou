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
// Two levels: a few groups (bottom bar on iPad and phone, top on a computer)
// and the screens of the current group as tabs.
type GroupKey = "mostrador" | "tienda" | "negocio";
export interface NavItem { href: string; label: string; group: GroupKey }

const GROUPS: { key: GroupKey; label: string; icon: ReactNode }[] = [
  { key: "mostrador", label: "Mostrador", icon: <path d="M6 8h12l-1.2 11.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8L6 8Zm1-3h10M9 5l1-2h4l1 2" /> },
  { key: "tienda", label: "Tienda", icon: <path d="M5 8h14l-1 12H6L5 8Zm4 0V6a3 3 0 0 1 6 0v2" /> },
  { key: "negocio", label: "Negocio", icon: <path d="M4 20V10m6 10V4m6 16v-7m4 7H2" /> },
];

// The tab that owns the current page: exact match or the longest prefix.
function activeItem(nav: NavItem[]) {
  const here = location.pathname.replace(/\/$/, "") || "/";
  return nav.filter((n) => here === n.href || here.startsWith(`${n.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];
}

export function WorkBar({ title, user, nav, onLogout }: { title: string; user: string; nav: NavItem[]; onLogout?: () => void }) {
  const current = activeItem(nav);
  const group = current?.group ?? "mostrador";
  const groups = GROUPS.filter((g) => nav.some((n) => n.group === g.key));
  const items = nav.filter((n) => n.group === group);
  const home = nav.some((n) => n.href === "/admin") ? "/admin" : "/staff";
  const firstOf = (g: GroupKey) => nav.find((n) => n.group === g)!.href;
  return (
    <>
      <header className="workbar">
        <div className="workbar-top">
          <a href={home} className="workbar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
          <nav className="groups-top" aria-label="Áreas">
            {groups.map((g) => (
              <a key={g.key} href={firstOf(g.key)} className={g.key === group ? "on" : ""} aria-current={g.key === group ? "true" : undefined}>{g.label}</a>
            ))}
          </nav>
          <span className="tag who">{title} · {user}</span>
          {onLogout ? <button className="link" onClick={onLogout}>Salir</button> : null}
        </div>
        <nav className="tabs" aria-label="Secciones">
          {items.map((n) => (
            <a key={n.href} href={n.href} className={current?.href === n.href ? "tab on" : "tab"} aria-current={current?.href === n.href ? "page" : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
      </header>
      {groups.length > 1 ? (
        <nav className="bottombar" aria-label="Áreas">
          {groups.map((g) => (
            <a key={g.key} href={firstOf(g.key)} className={g.key === group ? "on" : ""} aria-current={g.key === group ? "true" : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true">{g.icon}</svg>
              <span>{g.label}</span>
            </a>
          ))}
        </nav>
      ) : null}
    </>
  );
}

export const staffNav = (isAdmin: boolean): NavItem[] => [
  { href: "/staff", label: "Nueva venta", group: "mostrador" },
  { href: "/staff/clases", label: "Clases", group: "mostrador" },
  { href: "/staff/hoy", label: "Ventas de hoy", group: "mostrador" },
  { href: isAdmin ? "/admin/clientas" : "/staff/clientas", label: "Clientas", group: "mostrador" },
  { href: "/staff/mensajes", label: "Seguimiento", group: "mostrador" },
  { href: "/staff/productos", label: "Productos", group: "tienda" },
  { href: "/staff/inventario", label: "Inventario", group: "tienda" },
  { href: "/staff/reportes", label: "Reportes", group: "tienda" },
  ...(isAdmin
    ? ([
        { href: "/admin", label: "Inicio", group: "negocio" },
        { href: "/admin/pagos", label: "Pagar maestras", group: "negocio" },
        { href: "/admin/finanzas", label: "Finanzas", group: "negocio" },
        { href: "/admin/ventas", label: "Estadísticas", group: "negocio" },
        { href: "/admin/equipo", label: "Equipo", group: "negocio" },
      ] as NavItem[])
    : []),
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
