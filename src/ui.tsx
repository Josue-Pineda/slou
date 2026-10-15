import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, type Member } from "./api";
import { Logo } from "./LoyaltyCard";

// ---------- toasts ----------
type Toast = { id: number; text: string; tone: "ok" | "error" };
const ToastCtx = createContext<(text: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 6000 : 3000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>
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
export interface NavItem { href: string; label: string }

export function WorkBar({ title, user, nav, onLogout }: { title: string; user: string; nav: NavItem[]; onLogout?: () => void }) {
  const raw = location.pathname.replace(/\/$/, "") || "/";
  // A product page lights up the Products tab.
  const here = raw.startsWith("/staff/productos/") ? "/staff/productos" : raw.startsWith("/admin/finanzas") ? "/admin/finanzas" : raw;
  return (
    <header className="workbar">
      <div className="workbar-top">
        <a href="/staff" className="workbar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        <span className="tag">{title} · {user}</span>
        {onLogout ? <button className="link" onClick={onLogout}>Salir</button> : null}
      </div>
      <nav className="tabs" aria-label="Secciones">
        {nav.map((n) => (
          <a key={n.href} href={n.href} className={here === n.href ? "tab on" : "tab"} aria-current={here === n.href ? "page" : undefined}>
            {n.label}
          </a>
        ))}
      </nav>
    </header>
  );
}

export const staffNav = (isAdmin: boolean): NavItem[] => [
  { href: "/staff", label: "Nueva venta" },
  { href: "/staff/hoy", label: "Ventas de hoy" },
  { href: "/staff/productos", label: "Productos" },
  { href: "/staff/inventario", label: "Inventario" },
  { href: "/staff/reportes", label: "Reportes" },
  { href: isAdmin ? "/admin/clientas" : "/staff/clientas", label: "Clientas" },
  ...(isAdmin
    ? [
        { href: "/admin", label: "Dashboard" },
        { href: "/admin/finanzas", label: "Finanzas" },
        { href: "/admin/equipo", label: "Equipo" },
      ]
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
