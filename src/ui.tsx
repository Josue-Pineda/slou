import { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, type Member, type User } from "./api";
import { Banknote, Bell, CalendarDays, ChartColumn, ClipboardCheck, HandCoins, Landmark, LayoutGrid, LogOut, MessageCircle, Package, Plus, Receipt, ShieldCheck, ShoppingBag, UserRound, Users, X, type LucideIcon, type LucideProps } from "lucide-react";
import { Logo } from "./Logo";
import { enablePush, PUSH_WHY } from "./push";

const ReformerIcon = forwardRef<SVGSVGElement, LucideProps>(function ReformerIcon({ size = 24, strokeWidth = 2, ...props }, ref) {
  return <svg ref={ref} width={size} height={size} viewBox="0 0 28 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d="M3 10h21v5H3zM8 7h10v3H8zM5 15l-1 5m18-5 1 5m1-10 1-6h-3M3 10 2 7" />
  </svg>;
});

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

// A grey outline of the content while it loads, so the page does not jump when
// the data lands. It fades in only if loading takes a moment; "small" is one
// line, for a search under a field.
export const Loading = ({ text = "Cargando…", small = false }: { text?: string; small?: boolean }) => (
  <div className={small ? "skeleton small" : "skeleton"} role="status">
    <span className="sr-only">{text}</span>
    <i aria-hidden /><i aria-hidden />{small ? null : <i aria-hidden />}
  </div>
);

// Something that slides away before it unmounts: `close` marks it "closing"
// (the CSS plays the exit) and then calls `onClose`. Without motion it is at once.
const EXIT_MS = 160;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function useExit(onClose: () => void) {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => {
    if (reducedMotion()) return onClose();
    setClosing(true);
    setTimeout(() => { setClosing(false); onClose(); }, EXIT_MS);
  }, [onClose]);
  return [closing, close] as const;
}

// ---------- work-area chrome (reception & admin) ----------
// Two levels, always visible: sections in the side menu (a rail on an iPad, a
// bottom bar on a phone) and the pages of the current section as tabs at the top.

// Closes a popover on Escape or a tap outside it.
function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); window.removeEventListener("keydown", esc); };
  }, [open, close, ref]);
}

// Quick actions, behind "Nuevo" in the top bar of every work screen. The menu
// holds places; this holds the things done many times a day.
export const QUICK: { href: string; label: string; icon: LucideIcon; admin?: boolean }[] = [
  { href: "/staff", label: "Nueva venta", icon: ShoppingBag },
  { href: "/staff/clases", label: "Registrar clases", icon: ClipboardCheck },
  { href: "/admin/pagos", label: "Pagar maestras", icon: HandCoins, admin: true },
  { href: "/admin/finanzas/gastos", label: "Registrar gasto", icon: Receipt, admin: true },
  { href: "/admin/finanzas/ingresos", label: "Registrar ingreso", icon: Banknote, admin: true },
  { href: "/staff/mensajes", label: "Seguimiento", icon: MessageCircle },
];

// Who is signed in, for the avatar; App sets it once per load.
let signedIn: User | null = null;
export const setSignedIn = (u: User | null) => { signedIn = u; };
const initials = (u: User) => ((u.firstName?.[0] ?? u.email[0] ?? "") + (u.lastName?.[0] ?? "")).toUpperCase();

function Avatar({ u, size = 36 }: { u: User; size?: number }) {
  const [broken, setBroken] = useState(false);
  return u.photoUrl && !broken
    ? <img className="avatar-img" src={u.photoUrl} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className="avatar-initials" style={{ width: size, height: size, fontSize: size * 0.38 }}>{initials(u)}</span>;
}

// The circle at the top right: account, team (admin) and sign out.
function ProfileMenu({ onLogout }: { onLogout?: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ firstName: signedIn?.firstName ?? "", lastName: signedIn?.lastName ?? "" });
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);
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
      <button className="avatar-btn" aria-label="Mi cuenta" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)}><Avatar u={u} size={40} /></button>
      {open ? (
        <div className="pop profile-pop" role="menu">
          <div className="profile-head">
            <Avatar u={u} size={44} />
            <div><strong>{fullName}</strong><span className="muted block small">{u.email}</span><span className="role-chip">{u.role === "admin" ? "Administración" : "Front Desk"}</span></div>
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
              <button role="menuitem" className="pop-item" onClick={() => setEditing(true)}><UserRound aria-hidden />Editar mi nombre</button>
              {u.role === "admin" ? <a role="menuitem" className="pop-item" href="/admin/equipo"><ShieldCheck aria-hidden />Equipo y accesos</a> : null}
              <button role="menuitem" className="pop-item" onClick={testPush}><Bell aria-hidden />Probar notificaciones aquí</button>
              {onLogout ? <button role="menuitem" className="pop-item danger-text" onClick={onLogout}><LogOut aria-hidden />Cerrar sesión</button> : null}
            </>
          )}
          {!editing && error ? <p className="muted small profile-note">{error}</p> : null}
          <p className="muted small profile-note">La foto viene de tu cuenta de Google.</p>
        </div>
      ) : null}
    </div>
  );
}

// "Nuevo" in the top bar: the quick actions from any screen, so a sale can be
// started without going back to Inicio.
function NewMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);
  const isAdmin = signedIn?.role === "admin";
  const here = location.pathname.replace(/\/$/, "") || "/";
  return (
    <div className="new-menu" ref={ref}>
      <button className="primary new-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Plus aria-hidden /><span>Nuevo</span>
      </button>
      {open ? (
        <nav className="pop new-pop" aria-label="Accesos rápidos">
          {QUICK.filter((q) => isAdmin || !q.admin).map((q) => (
            <a key={q.href} href={q.href} className="pop-item" aria-current={here === q.href ? "page" : undefined}>
              <q.icon aria-hidden />{q.label}
            </a>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

export interface NavItem { href: string; label: string; section: string }

// The sections, in menu order, with their icon. A section's link opens its first page.
const SECTIONS: { name: string; icon: LucideIcon }[] = [
  { name: "Inicio", icon: ReformerIcon },
  { name: "Ventas", icon: ShoppingBag },
  { name: "Clases", icon: CalendarDays },
  { name: "Clientas", icon: Users },
  { name: "Nómina", icon: HandCoins },
  { name: "Tienda", icon: Package },
  { name: "Finanzas", icon: Landmark },
  { name: "Reportes", icon: ChartColumn },
];

// A phone's bottom bar has room for five: past that, the last one is "Más".
const BAR_MAX = 5;

// The item that owns the current page: exact match or the longest prefix. The
// two area roots (Inicio, Nueva venta) only own themselves.
function activeItem(nav: NavItem[]) {
  const here = location.pathname.replace(/\/$/, "") || "/";
  return nav.filter((n) => here === n.href || (n.href !== "/admin" && n.href !== "/staff" && here.startsWith(`${n.href}/`))).sort((a, b) => b.href.length - a.href.length)[0];
}

export function WorkBar({ title, nav, onLogout }: { title: string; user?: string; nav: NavItem[]; onLogout?: () => void }) {
  const current = activeItem(nav);
  // The link just tapped, highlighted at once while the next page loads.
  const [going, setGoing] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [sheetClosing, closeSheet] = useExit(useCallback(() => setMore(false), []));
  const home = nav.some((n) => n.href === "/admin") ? "/admin" : "/staff";
  const sections = SECTIONS.map((s) => ({ ...s, pages: nav.filter((n) => n.section === s.name) })).filter((s) => s.pages.length);
  const here = going ? sections.find((s) => s.pages.some((p) => p.href === going))?.name : current?.section;
  const pages = sections.find((s) => s.name === current?.section)?.pages ?? [];
  const inBar = sections.length > BAR_MAX ? sections.slice(0, BAR_MAX - 1) : sections;
  const inMore = sections.length > BAR_MAX && !inBar.some((s) => s.name === here);
  useEffect(() => {
    if (!more) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && closeSheet();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [more, closeSheet]);
  const go = (href: string) => { setGoing(href); setMore(false); };
  // On a narrow screen the tabs scroll: bring the current one into view.
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = tabs.current?.querySelector<HTMLElement>("a.on");
    if (on && tabs.current) tabs.current.scrollLeft = on.offsetLeft - (tabs.current.clientWidth - on.offsetWidth) / 2;
  }, []);
  const sectionLink = (s: (typeof sections)[number], cls: string) => (
    <a key={s.name} href={s.pages[0].href} className={`${cls}${here === s.name ? " on" : ""}`}
      aria-current={here === s.name ? "true" : undefined} onClick={() => go(s.pages[0].href)}>
      <span className="nav-icon"><s.icon aria-hidden /></span><span className="nav-label">{s.name}</span>
    </a>
  );
  return (
    <>
      <aside className="sidebar" aria-label={`Menú de ${title}`}>
        <a href={home} className="sidebar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        <nav className="sidebar-nav">{sections.map((s) => sectionLink(s, "side-link"))}</nav>
      </aside>

      <header className="topbar">
        <a href={home} className="topbar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        {pages.length > 1 ? (
          <nav className="page-tabs" aria-label={current?.section} ref={tabs}>
            {pages.map((p) => {
              const on = (going ?? current?.href) === p.href;
              return <a key={p.href} href={p.href} className={on ? "on" : undefined} aria-current={current?.href === p.href ? "page" : undefined} onClick={() => go(p.href)}>{p.label}</a>;
            })}
          </nav>
        ) : <span className="page-tabs-spacer" />}
        <div className="topbar-actions">
          <NewMenu />
          <ProfileMenu onLogout={onLogout} />
        </div>
      </header>

      <nav className="bottom-nav" aria-label={`Menú de ${title}`}>
        {inBar.map((s) => sectionLink(s, "bottom-link"))}
        {sections.length > BAR_MAX ? (
          <button className={`bottom-link${inMore || more ? " on" : ""}`} aria-expanded={more} onClick={() => (more ? closeSheet() : setMore(true))}>
            <span className="nav-icon"><LayoutGrid aria-hidden /></span><span className="nav-label">Más</span>
          </button>
        ) : null}
      </nav>
      {more ? (
        <div className={sheetClosing ? "sheet-backdrop closing" : "sheet-backdrop"} onClick={closeSheet}>
          <nav className="sheet" aria-label="Todas las secciones" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head"><strong>Secciones</strong><button className="icon-btn" aria-label="Cerrar" onClick={closeSheet}><X aria-hidden /></button></div>
            {sections.map((s) => (
              <div key={s.name} className={here === s.name ? "sheet-section on" : "sheet-section"}>
                {s.pages.length === 1 ? (
                  <a className="sheet-title" href={s.pages[0].href} onClick={() => go(s.pages[0].href)}><s.icon aria-hidden />{s.name}</a>
                ) : (
                  <>
                    <span className="sheet-title"><s.icon aria-hidden />{s.name}</span>
                    <div className="sheet-links">
                      {s.pages.map((p) => <a key={p.href} href={p.href} className={current?.href === p.href ? "on" : undefined} onClick={() => go(p.href)}>{p.label}</a>)}
                    </div>
                  </>
                )}
              </div>
            ))}
          </nav>
        </div>
      ) : null}
    </>
  );
}

// One place per screen, by section. Nómina holds paying teachers (week and
// month; its totals feed Finanzas as "Sueldos"); the timetable lives in Clases.
export const staffNav = (isAdmin: boolean): NavItem[] => [
  ...(isAdmin ? [{ href: "/admin", label: "Inicio", section: "Inicio" }] : []),
  { href: "/staff", label: "Nueva venta", section: "Ventas" },
  { href: "/staff/hoy", label: "Ventas del día", section: "Ventas" },
  { href: "/staff/clases", label: "Clases y reservas", section: "Clases" },
  ...(isAdmin
    ? [
        { href: "/admin/horario", label: "Horario semanal", section: "Clases" },
        { href: "/admin/reservas", label: "Reglas de reserva", section: "Clases" },
      ]
    : []),
  { href: isAdmin ? "/admin/clientas" : "/staff/clientas", label: "Clientas", section: "Clientas" },
  { href: "/staff/mensajes", label: "Seguimiento", section: "Clientas" },
  ...(isAdmin
    ? [
        { href: "/admin/pagos", label: "Semana", section: "Nómina" },
        { href: "/admin/finanzas/maestras", label: "Mes", section: "Nómina" },
      ]
    : []),
  { href: "/staff/productos", label: "Productos y paquetes", section: "Tienda" },
  { href: "/staff/inventario", label: "Inventario", section: "Tienda" },
  ...(isAdmin
    ? [
        { href: "/admin/finanzas", label: "Resumen del mes", section: "Finanzas" },
        { href: "/admin/finanzas/ingresos", label: "Ingresos", section: "Finanzas" },
        { href: "/admin/finanzas/gastos", label: "Gastos", section: "Finanzas" },
        { href: "/admin/finanzas/plataformas", label: "Plataformas", section: "Finanzas" },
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
      {state.status === "loading" ? <Loading text="Buscando…" small /> : null}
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
  const [closing, close] = useExit(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div className={closing ? "modal-backdrop closing" : "modal-backdrop"} onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Cerrar" onClick={close}><X aria-hidden /></button>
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
