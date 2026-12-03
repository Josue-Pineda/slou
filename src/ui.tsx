import { createContext, type PointerEvent, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, type Member, type User } from "./api";
import { ArrowDown, ArrowUp, ArrowUpDown, Banknote, Bell, Check, ChevronDown, GripVertical, ChartColumn, ClipboardCheck, FileText, HandCoins, KeyRound, Landmark, LayoutGrid, LogOut, Menu, MessageCircle, Package, Plus, Receipt, RotateCcw, Search, Settings, ShieldCheck, ShoppingBag, Smartphone, Trash2, UserRound, Users, X, type LucideIcon } from "lucide-react";
import { Logo, LogoMark } from "./Logo";
import { navigate } from "./nav";
import { passkeyCapabilities, registerPasskey } from "./passkeys";
import { enablePush, PUSH_WHY } from "./push";

import { ReformerIcon, PilatesCalendarIcon } from "./PilatesIcons";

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
  { href: "/admin/finanzas/gastos?nuevo=1", label: "Registrar gasto", icon: Receipt, admin: true },
  { href: "/admin/finanzas/ingresos?nuevo=1", label: "Registrar ingreso", icon: Banknote, admin: true },
  { href: "/admin/finanzas/facturas?nuevo=1", label: "Nueva factura", icon: FileText, admin: true },
  { href: "/staff/mensajes", label: "Seguimiento", icon: MessageCircle },
];

// Reads and clears ?nuevo=1 so "+ Nuevo" opens the target form once without reopening on reload.
export function consumeNewParam(): boolean {
  const u = new URL(location.href);
  if (u.searchParams.get("nuevo") !== "1") return false;
  u.searchParams.delete("nuevo");
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
  return true;
}

// Keeps the selected ?mes=YYYY-MM when switching between Finanzas tabs.
function withFinanceMonth(href: string): string {
  if (!location.pathname.startsWith("/admin/finanzas") || !href.startsWith("/admin/finanzas")) return href;
  const mes = new URLSearchParams(location.search).get("mes");
  if (!mes || !/^\d{4}-\d{2}$/.test(mes)) return href;
  const u = new URL(href, location.origin);
  if (!u.searchParams.has("mes")) u.searchParams.set("mes", mes);
  return u.pathname + u.search + u.hash;
}

// Who is signed in, for the avatar; App sets it once per load.
let signedIn: User | null = null;
export const setSignedIn = (u: User | null) => { signedIn = u; };
const initials = (u: User) => ((u.firstName?.[0] ?? u.email[0] ?? "") + (u.lastName?.[0] ?? "")).toUpperCase();

// Initials sit on the type scale (11–20 px), about 38 % of the circle.
const avatarFont = (size: number) => [11, 12, 13, 14, 15, 16, 18, 20].reduce((a, b) => (Math.abs(b - size * 0.38) < Math.abs(a - size * 0.38) ? b : a));
function Avatar({ u, size = 36 }: { u: User; size?: number }) {
  const [broken, setBroken] = useState(false);
  return u.photoUrl && !broken
    ? <img className="avatar-img" src={u.photoUrl} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className="avatar-initials" style={{ width: size, height: size, fontSize: avatarFont(size) }}>{initials(u)}</span>;
}

// The circle at the top right: account, team (admin) and sign out.
function ProfileMenu({ onLogout, onSecurity }: { onLogout?: () => void; onSecurity?: () => void }) {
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
              {onSecurity ? <button role="menuitem" className="pop-item" onClick={() => { setOpen(false); onSecurity(); }}><KeyRound aria-hidden />Seguridad y sesiones</button> : null}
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

interface ActiveSessionRow { id: string; device: string; createdAt: string; lastUsedAt: string; current: boolean }
interface PasskeyItem { id: string; name: string; deviceType: string; backedUp: boolean; createdAt: string; lastUsedAt: string | null }

const shortWhen = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function SecurityModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [sessions, setSessions] = useState<ActiveSessionRow[] | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyItem[] | null>(null);
  const [pkCaps, setPkCaps] = useState({ supported: false, platform: false, conditional: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    Promise.all([
      api<{ sessions: ActiveSessionRow[] }>("/auth/sessions"),
      api<{ passkeys: PasskeyItem[] }>("/auth/passkeys"),
    ])
      .then(([s, p]) => { setSessions(s.sessions); setPasskeys(p.passkeys); })
      .catch((e) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    load();
    passkeyCapabilities().then(setPkCaps);
  }, [load]);

  const addPasskey = async () => {
    setBusy("add-pk"); setError(null);
    try {
      const res = await registerPasskey();
      if (res.ok) { toast(`Passkey guardada (${res.name})`); load(); }
      else if (!res.cancelled && res.message) setError(res.message);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };

  const removePasskey = async (id: string) => {
    setBusy(`pk:${id}`); setError(null);
    try {
      await api(`/auth/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast("Passkey eliminada");
      load();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };

  const revokeSession = async (id: string) => {
    setBusy(`s:${id}`); setError(null);
    try {
      await api(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      toast("Sesión cerrada");
      load();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };

  const revokeOthers = async () => {
    setBusy("revoke-others"); setError(null);
    try {
      const r = await api<{ revoked: number }>("/auth/sessions/revoke-others", { method: "POST", body: {} });
      toast(r.revoked ? `Se cerraron ${r.revoked} ${r.revoked === 1 ? "sesión" : "sesiones"}` : "No había otras sesiones activas");
      load();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(null); }
  };

  const otherCount = (sessions ?? []).filter((s) => !s.current).length;

  return (
    <Modal title="Seguridad y sesiones" onClose={onClose}>
      <div className="security-modal">
        {error ? <p className="error" role="alert">{error}</p> : null}
        <section className="security-block">
          <div className="security-block-head">
            <div>
              <h3>Passkeys (Face ID / huella)</h3>
              <p className="muted small">Entra en un toque desde este dispositivo sin esperar código por correo.</p>
            </div>
            {pkCaps.supported ? (
              <button type="button" className="primary small" disabled={busy !== null} onClick={addPasskey}>
                {busy === "add-pk" ? "Guardando…" : "Agregar Passkey"}
              </button>
            ) : null}
          </div>
          {!pkCaps.supported ? <p className="muted small">Este navegador no soporta Passkeys en la dirección actual.</p> : null}
          {!passkeys ? <Loading small /> : passkeys.length === 0 ? (
            <p className="muted small">Aún no tienes Passkeys guardadas.</p>
          ) : (
            <ul className="security-list">
              {passkeys.map((pk) => (
                <li key={pk.id}>
                  <span className="security-icon" aria-hidden><KeyRound /></span>
                  <div className="security-info">
                    <strong>{pk.name}</strong>
                    <span className="muted small">
                      {pk.backedUp ? "Sincronizada" : "Solo este dispositivo"} · agregada {shortWhen(pk.createdAt)}
                      {pk.lastUsedAt ? ` · último uso ${shortWhen(pk.lastUsedAt)}` : ""}
                    </span>
                  </div>
                  <button type="button" className="ghost small" aria-label={`Eliminar Passkey ${pk.name}`} disabled={busy !== null} onClick={() => removePasskey(pk.id)}>
                    <Trash2 aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="security-block">
          <div className="security-block-head">
            <div>
              <h3>Sesiones activas</h3>
              <p className="muted small">Dispositivos con sesión abierta en tu cuenta.</p>
            </div>
            {otherCount > 0 ? (
              <button type="button" className="secondary small" disabled={busy !== null} onClick={revokeOthers}>
                {busy === "revoke-others" ? "Cerrando…" : `Cerrar otras (${otherCount})`}
              </button>
            ) : null}
          </div>
          {!sessions ? <Loading small /> : (
            <ul className="security-list">
              {sessions.map((s) => (
                <li key={s.id}>
                  <span className="security-icon" aria-hidden><Smartphone /></span>
                  <div className="security-info">
                    <strong>{s.device}{s.current ? <span className="chip">Este dispositivo</span> : null}</strong>
                    <span className="muted small">Última actividad {shortWhen(s.lastUsedAt)} · inició {shortWhen(s.createdAt)}</span>
                  </div>
                  {!s.current ? (
                    <button type="button" className="ghost small" disabled={busy !== null} onClick={() => revokeSession(s.id)}>Cerrar</button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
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
  { name: "Clases", icon: PilatesCalendarIcon },
  { name: "Clientas", icon: Users },
  { name: "Nómina", icon: HandCoins },
  { name: "Tienda", icon: Package },
  { name: "Finanzas", icon: Landmark },
  { name: "Reportes", icon: ChartColumn },
  { name: "Configuración", icon: Settings },
];

// Each staff member can reorder the sections (drag and drop). The order lives
// in their account; a local copy paints it at once on the next load.
let navOrder: string[] | null = null;
let navOrderLoad: Promise<string[]> | null = null;
const navKey = () => `slou.navOrder.${signedIn?.id ?? ""}`;
function readLocalOrder(): string[] | null {
  try { const v = localStorage.getItem(navKey()); return v ? (JSON.parse(v) as string[]) : null; } catch { return null; }
}
function writeLocalOrder(order: string[]) {
  try { localStorage.setItem(navKey(), JSON.stringify(order)); } catch { /* private mode: the account copy still holds it */ }
}
function useNavOrder(): [string[], (order: string[]) => Promise<void>] {
  const [order, setOrder] = useState<string[]>(() => navOrder ?? readLocalOrder() ?? []);
  useEffect(() => {
    navOrderLoad ??= api<{ order: string[] }>("/staff/me/nav-order").then((r) => { navOrder = r.order; writeLocalOrder(r.order); return r.order; });
    let live = true;
    navOrderLoad.then((o) => live && setOrder(o)).catch(() => {});
    return () => { live = false; };
  }, []);
  const save = useCallback(async (next: string[]) => {
    const before = order;
    setOrder(next); navOrder = next; writeLocalOrder(next); navOrderLoad = Promise.resolve(next);
    try { await api("/staff/me/nav-order", { method: "PUT", body: { order: next } }); }
    catch (e) { setOrder(before); navOrder = before; writeLocalOrder(before); navOrderLoad = Promise.resolve(before); throw e; }
  }, [order]);
  return [order, save];
}
// Chosen sections first, in the chosen order; any others keep the default order after them.
const byOrder = <T extends { name: string }>(list: T[], order: string[]) => {
  const rank = (n: string) => { const i = order.indexOf(n); return i < 0 ? order.length + SECTIONS.findIndex((s) => s.name === n) : i; };
  return [...list].sort((a, b) => rank(a.name) - rank(b.name));
};

// The editor: drag a row by its handle (mouse, pen or finger), or use the arrows
// or Alt + arrow keys. Nothing is saved until "Listo".
function NavOrderEditor({ items, onDone }: { items: { name: string; icon: LucideIcon }[]; onDone: (order: string[] | null) => void }) {
  const [list, setList] = useState(items);
  const [dragging, setDragging] = useState<string | null>(null);
  const box = useRef<HTMLOListElement>(null);
  const move = (from: number, to: number) => setList((l) => {
    if (to < 0 || to >= l.length || from === to) return l;
    const next = [...l]; const [it] = next.splice(from, 1); next.splice(to, 0, it); return next;
  });
  const onPointerDown = (name: string) => (e: PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(name);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!dragging || !box.current) return;
    const rows = [...box.current.querySelectorAll<HTMLElement>("li")];
    const target = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
    setList((l) => {
      const from = l.findIndex((x) => x.name === dragging);
      let to = target < 0 ? l.length - 1 : target;
      if (to > from) to -= 1;
      if (to === from) return l;
      const next = [...l]; const [it] = next.splice(from, 1); next.splice(to, 0, it); return next;
    });
  };
  const stop = () => setDragging(null);
  return (
    <div className="nav-editor">
      <p className="muted small">Arrastra cada sección desde <GripVertical className="inline-icon" aria-label="el asa" /> o usa las flechas. El orden se guarda en tu cuenta.</p>
      <ol ref={box} aria-label="Orden del menú">
        {list.map((s, i) => (
          <li key={s.name} className={dragging === s.name ? "dragging" : undefined} tabIndex={0}
            aria-label={`${s.name}, lugar ${i + 1} de ${list.length}. Alt y flechas para mover.`}
            onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); move(i, i + (e.key === "ArrowUp" ? -1 : 1)); } }}>
            <span className="nav-pos" aria-hidden>{i + 1}</span>
            <span className="nav-icon" aria-hidden><s.icon /></span>
            <span className="nav-name">{s.name}</span>
            <span className="nav-arrows">
              <button type="button" className="icon-btn" aria-label={`Subir ${s.name}`} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp aria-hidden /></button>
              <button type="button" className="icon-btn" aria-label={`Bajar ${s.name}`} disabled={i === list.length - 1} onClick={() => move(i, i + 1)}><ArrowDown aria-hidden /></button>
            </span>
            <span className="nav-grip" aria-hidden title="Arrastrar" onPointerDown={onPointerDown(s.name)} onPointerMove={onPointerMove} onPointerUp={stop} onPointerCancel={stop}><GripVertical /></span>
          </li>
        ))}
      </ol>
      <div className="nav-editor-actions">
        <button type="button" className="ghost small" onClick={() => onDone([])}><RotateCcw aria-hidden />Orden original</button>
        <span className="spacer" />
        <button type="button" className="link small" onClick={() => onDone(null)}>Cancelar</button>
        <button type="button" className="primary small" onClick={() => onDone(list.map((s) => s.name))}><Check aria-hidden />Guardar orden</button>
      </div>
    </div>
  );
}

// Tablet and desktop: a narrow rail of icons that opens over the page, without
// moving it. With a mouse it opens on hover and ☰ pins it open (remembered on
// this device; pinned, it makes room for itself). On touch, ☰ opens it until a
// link, the backdrop or Esc closes it. Keyboard focus opens it too.
const PIN_KEY = "slou.navPinned";
const HOVER_DELAY = 90; // ms: a pointer just passing by does not open it
const finePointer = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
function useSideRail(here: string | undefined) {
  const ref = useRef<HTMLElement>(null);
  const [pinned, setPinned] = useState(() => { try { return localStorage.getItem(PIN_KEY) === "1"; } catch { return false; } });
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [keys, setKeys] = useState(false);
  const [fine, setFine] = useState(finePointer);
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(hover: hover) and (pointer: fine)");
    const on = () => setFine(mq.matches);
    mq.addEventListener("change", on);
    return () => { mq.removeEventListener("change", on); window.clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  const toggle = () => {
    if (!fine) return setOpen((v) => !v);
    const next = !pinned;
    setPinned(next);
    try { localStorage.setItem(PIN_KEY, next ? "1" : "0"); } catch { /* private mode: pinned for this page only */ }
  };
  const handlers = {
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "touch") return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setHover(true), HOVER_DELAY);
    },
    onPointerLeave: () => { window.clearTimeout(timer.current); setHover(false); },
    // Only keyboard focus opens it: a mouse click leaves focus on the link, and
    // the rail must not stay open after the pointer has left.
    onFocus: (e: React.FocusEvent<HTMLElement>) => { if (e.target.matches(":focus-visible")) setKeys(true); },
    onBlur: (e: React.FocusEvent<HTMLElement>) => { if (!ref.current?.contains(e.relatedTarget as Node | null)) setKeys(false); },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === "Escape" && (keys || hover)) { setKeys(false); setHover(false); (document.activeElement as HTMLElement | null)?.blur(); }
    },
  };
  const toggleLabel = fine ? (pinned ? "Soltar el menú" : "Fijar el menú abierto") : (open ? "Cerrar el menú" : "Abrir el menú");
  return {
    ref, pinned, open, fine, handlers, toggle, toggleLabel,
    expanded: pinned || open || hover || keys,
    close: () => setOpen(false),
    // The current section's pages show by default; any group can be opened or closed.
    groupOpen: (name: string) => groups[name] ?? name === here,
    toggleGroup: (name: string) => setGroups((g) => ({ ...g, [name]: !(g[name] ?? name === here) })),
  };
}

// A phone's bottom bar has room for five: past that, the last one is "Más".
const BAR_MAX = 5;

// The item that owns the current page: exact match or the longest prefix. The
// two area roots (Inicio, Nueva venta) only own themselves.
function activeItem(nav: NavItem[]) {
  const here = location.pathname.replace(/\/$/, "") || "/";
  return nav.filter((n) => here === n.href || (n.href !== "/admin" && n.href !== "/staff" && here.startsWith(`${n.href}/`))).sort((a, b) => b.href.length - a.href.length)[0];
}

export function WorkBar({ title, nav, onLogout, floating }: { title: string; user?: string; nav: NavItem[]; onLogout?: () => void; floating?: boolean }) {
  const current = activeItem(nav);
  // The link just tapped, highlighted at once while the next page loads.
  const [going, setGoing] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [sheetClosing, closeSheet] = useExit(useCallback(() => setMore(false), []));
  const home = nav.some((n) => n.href === "/admin") ? "/admin" : "/staff";
  const [order, saveOrder] = useNavOrder();
  const [editing, setEditing] = useState(false);
  const [palette, setPalette] = useState(false);
  const [security, setSecurity] = useState(false);
  const toast = useToast();
  const sections = byOrder(SECTIONS.map((s) => ({ ...s, pages: nav.filter((n) => n.section === s.name) })).filter((s) => s.pages.length), order);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const finishEdit = (next: string[] | null) => {
    setEditing(false);
    if (next) saveOrder(next).then(() => toast(next.length ? "Guardamos el orden del menú" : "El menú volvió a su orden original"), (e) => toast(errorText(e), "error"));
  };
  const here = going ? sections.find((s) => s.pages.some((p) => p.href === going))?.name : current?.section;
  const side = useSideRail(current?.section);
  const pages = sections.find((s) => s.name === current?.section)?.pages ?? [];
  const inBar = sections.length > BAR_MAX ? sections.slice(0, BAR_MAX - 1) : sections;
  const inMore = sections.length > BAR_MAX && !inBar.some((s) => s.name === here);
  useBodyScrollLock(more);
  useEffect(() => {
    if (!more) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && closeSheet();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [more, closeSheet]);
  const go = (href: string) => { setGoing(href); setMore(false); side.close(); };
  // On a narrow screen the tabs scroll: bring the current one into view.
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = tabs.current?.querySelector<HTMLElement>("a.on");
    if (on && tabs.current) tabs.current.scrollLeft = on.offsetLeft - (tabs.current.clientWidth - on.offsetWidth) / 2;
  }, [current?.href]);
  const sectionLink = (s: (typeof sections)[number], cls: string, tip?: boolean) => (
    <a key={s.name} href={s.pages[0].href} className={`${cls}${here === s.name ? " on" : ""}`}
      aria-current={here === s.name ? "true" : undefined} onClick={() => go(s.pages[0].href)}
      aria-label={tip ? s.name : undefined} title={tip && !side.expanded ? s.name : undefined}>
      <span className="nav-icon"><s.icon aria-hidden /></span><span className="nav-label">{s.name}</span>
    </a>
  );
  return (
    <>
      <aside ref={side.ref} className={`sidebar${side.expanded ? " expanded" : ""}${side.pinned ? " pinned" : ""}`} aria-label={`Menú de ${title}`} {...side.handlers}>
        <div className="sidebar-inner">
          <div className="sidebar-head">
            <button type="button" className={`side-toggle${side.pinned || side.open ? " on" : ""}`} onClick={side.toggle}
              aria-label={side.toggleLabel} title={side.toggleLabel} {...(side.fine ? { "aria-pressed": side.pinned } : { "aria-expanded": side.open })}>
              {side.expanded ? (side.open ? <X aria-hidden /> : <Menu aria-hidden />) : <LogoMark />}
            </button>
            <a href={home} className="sidebar-logo" aria-label="Inicio" tabIndex={side.expanded ? undefined : -1}><Logo name="Slou" small /></a>
          </div>
          <nav className="sidebar-nav">
            {sections.map((s, i) => {
              const many = s.pages.length > 1;
              const shown = many && side.groupOpen(s.name);
              return (
                <div key={s.name} className="side-group">
                  <div className="side-row">
                    {sectionLink(s, "side-link", true)}
                    {many ? (
                      <button type="button" className="side-caret" aria-expanded={shown} aria-controls={`side-pages-${i}`}
                        aria-label={`Páginas de ${s.name}`} onClick={() => side.toggleGroup(s.name)}><ChevronDown aria-hidden /></button>
                    ) : null}
                  </div>
                  {many ? (
                    <div id={`side-pages-${i}`} className={`side-sub${shown ? " open" : ""}`}>
                      <ul>
                        {s.pages.map((p) => {
                          const target = withFinanceMonth(p.href);
                          return (
                            <li key={p.href}><a href={target} className={(going ?? current?.href) === p.href ? "on" : undefined}
                              aria-current={current?.href === p.href ? "page" : undefined} onClick={() => go(p.href)}>{p.label}</a></li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </nav>
          <button type="button" className="nav-sort-btn" aria-label="Ordenar el menú" title={side.expanded ? undefined : "Ordenar el menú"} onClick={() => setEditing(true)}>
            <span className="nav-icon"><ArrowUpDown aria-hidden /></span><span className="nav-label">Ordenar</span>
          </button>
        </div>
      </aside>
      {side.open ? <div className="side-backdrop" aria-hidden onClick={side.close} /> : null}

      <header className={`topbar${pages.length > 1 ? "" : " no-pages"}${floating ? " floating" : ""}`}>
        <a href={home} className="topbar-logo" aria-label="Inicio"><Logo name="Slou" small /></a>
        {pages.length > 1 ? (
          <nav className="page-tabs" aria-label={current?.section} ref={tabs}>
            {pages.map((p) => {
              const on = (going ?? current?.href) === p.href;
              const target = withFinanceMonth(p.href);
              return <a key={p.href} href={target} className={on ? "on" : undefined} aria-current={current?.href === p.href ? "page" : undefined} onClick={() => go(p.href)}>{p.label}</a>;
            })}
          </nav>
        ) : <span className="page-tabs-spacer" />}
        <div className="topbar-actions">
          <button type="button" className="icon-btn quick-search-btn" aria-label="Buscar o ir rápido (⌘K)" title="Buscar o ir rápido (⌘K)" onClick={() => setPalette(true)}>
            <Search aria-hidden />
          </button>
          <NewMenu />
          <ProfileMenu onLogout={onLogout} onSecurity={() => setSecurity(true)} />
        </div>
      </header>
      <OfflineBanner />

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
            <div className="sheet-head"><strong>Secciones</strong>
              <span className="sheet-head-actions">
                <button className="link small" onClick={() => { setMore(false); setEditing(true); }}><ArrowUpDown aria-hidden />Ordenar</button>
                <button className="icon-btn" aria-label="Cerrar" title="Cerrar" onClick={closeSheet}><X aria-hidden /></button>
              </span>
            </div>
            {sections.map((s) => (
              <div key={s.name} className={here === s.name ? "sheet-section on" : "sheet-section"}>
                {s.pages.length === 1 ? (
                  <a className="sheet-title" href={s.pages[0].href} onClick={() => go(s.pages[0].href)}><s.icon aria-hidden />{s.name}</a>
                ) : (
                  <>
                    <span className="sheet-title"><s.icon aria-hidden />{s.name}</span>
                    <div className="sheet-links">
                      {s.pages.map((p) => <a key={p.href} href={withFinanceMonth(p.href)} className={current?.href === p.href ? "on" : undefined} onClick={() => go(p.href)}>{p.label}</a>)}
                    </div>
                  </>
                )}
              </div>
            ))}
          </nav>
        </div>
      ) : null}
      {editing ? <Modal title="Ordenar el menú" onClose={() => setEditing(false)}><NavOrderEditor items={sections} onDone={finishEdit} /></Modal> : null}
      {palette ? <QuickPalette nav={nav} onClose={() => setPalette(false)} /> : null}
      {security ? <SecurityModal onClose={() => setSecurity(false)} /> : null}
    </>
  );
}

// One place per screen, by section. Nómina holds paying teachers (week and
// month; its totals feed Finanzas as "Sueldos"); the timetable lives in Clases.
export const staffNav = (isAdmin: boolean): NavItem[] => [
  ...(isAdmin ? [{ href: "/admin", label: "Inicio", section: "Inicio" }] : []),
  { href: "/staff", label: "Nueva venta", section: "Ventas" },
  { href: "/staff/hoy", label: "Tickets del día", section: "Ventas" },
  { href: "/staff/clases", label: "Agenda y reservas", section: "Clases" },
  ...(isAdmin
    ? [
        { href: "/admin/horario", label: "Horario semanal", section: "Clases" },
        { href: "/admin/reservas", label: "Reglas de reserva", section: "Clases" },
      ]
    : []),
  { href: isAdmin ? "/admin/clientas" : "/staff/clientas", label: "Directorio", section: "Clientas" },
  { href: "/staff/mensajes", label: "Seguimiento", section: "Clientas" },
  ...(isAdmin
    ? [
        { href: "/admin/catalogos", label: "Administrar catálogos", section: "Configuración" },
        { href: "/admin/equipo", label: "Equipo y accesos", section: "Configuración" },
        { href: "/admin/pagos", label: "Semana", section: "Nómina" },
        { href: "/admin/finanzas/maestras", label: "Mes", section: "Nómina" },
        { href: "/admin/pagos/simulador", label: "Simulador", section: "Nómina" },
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
  { href: "/staff/reportes", label: "Ventas por periodo", section: "Reportes" },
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
      <SearchField autoFocus={autoFocus} placeholder="Buscar por nombre, teléfono o correo" label="Buscar clienta" value={q} onChange={setQ} />
      {state.status === "idle" ? <p className="muted hint">Escribe al menos 2 letras, o los últimos 4 dígitos del teléfono.</p> : null}
      {state.status === "loading" ? <Loading text="Buscando…" small /> : null}
      {state.status === "error" ? <p className="error">{state.error}</p> : null}
      {state.status === "done" && state.results.length === 0 ? (
        <Empty title={`No encontramos a nadie con “${state.for}”`}>
          Revisa cómo se escribe o prueba con su teléfono. Si no está registrada, agrégala como nueva clienta.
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

              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// Ref-counted body scroll lock so stacked modals/sheets never unlock prematurely
// and scrolling a tall form on iOS never drags the page underneath.
let scrollLocks = 0;
function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    scrollLocks += 1;
    document.documentElement.classList.add("scroll-locked");
    return () => {
      scrollLocks = Math.max(0, scrollLocks - 1);
      if (scrollLocks === 0) document.documentElement.classList.remove("scroll-locked");
    };
  }, [active]);
}

function OfflineBanner() {
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const onOff = () => setOffline(true);
    const onOn = () => setOffline(false);
    window.addEventListener("offline", onOff);
    window.addEventListener("online", onOn);
    return () => {
      window.removeEventListener("offline", onOff);
      window.removeEventListener("online", onOn);
    };
  }, []);
  if (!offline) return null;
  return <p className="offline-banner" role="status" aria-live="polite">Sin conexión a internet. Lo que ya escribiste sigue aquí; vuelve a intentar cuando regrese la señal.</p>;
}

// ---------- modal ----------
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const [closing, close] = useExit(onClose);
  useBodyScrollLock(true);
  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (prev?.isConnected) prev.focus({ preventScroll: true });
    };
  }, [close]);
  return (
    <div className={closing ? "modal-backdrop closing" : "modal-backdrop"} onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Cerrar" title="Cerrar" onClick={close}><X aria-hidden /></button>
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

// The one search field of the work area: magnifier, pill, placeholder that says
// what can be found. Every list search uses it so they all look alike.
export function SearchField({ value, onChange, placeholder, label, className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; className?: string; autoFocus?: boolean }) {
  return (
    <label className={`search-field${className ? ` ${className}` : ""}`}>
      <Search aria-hidden />
      <input type="search" enterKeyHint="search" autoFocus={autoFocus} placeholder={placeholder} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
      {value ? <button type="button" className="icon-btn search-clear" aria-label="Limpiar búsqueda" onClick={() => onChange("")}><X aria-hidden /></button> : null}
    </label>
  );
}

// Branded confirmation modal replacing native window.confirm dialogs across admin/staff screens.
export function ConfirmModal({
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancelar",
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => unknown;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-body">{body}</p>
      <div className="confirm-actions">
        <button type="button" className={danger ? "secondary danger-btn" : "primary"} disabled={busy} onClick={() => void onConfirm()}>
          {busy ? "Procesando…" : confirmLabel}
        </button>
        <button type="button" className="link" disabled={busy} onClick={onClose}>{cancelLabel}</button>
      </div>
    </Modal>
  );
}

// Command palette (Cmd/Ctrl+K or topbar magnifier): jumps to any section, quick action, or client profile.
interface PaletteClient { id: string; name: string; phone: string | null; email: string }
const foldPalette = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function QuickPalette({ nav, onClose }: { nav: NavItem[]; onClose: () => void }) {
  const isAdmin = signedIn?.role === "admin";
  const [q, setQ] = useState("");
  const debounced = useDebounced(q.trim(), 180);
  const [clients, setClients] = useState<PaletteClient[]>([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (debounced.length < 2) { setClients([]); setLoadingClients(false); return; }
    let cancelled = false;
    setLoadingClients(true);
    const endpoint = isAdmin
      ? `/admin/customers?filter=all&q=${encodeURIComponent(debounced)}`
      : `/staff/customers?q=${encodeURIComponent(debounced)}`;
    api<{ customers: PaletteClient[] }>(endpoint)
      .then((r) => { if (!cancelled) setClients(r.customers.slice(0, 6)); })
      .catch(() => { if (!cancelled) setClients([]); })
      .finally(() => { if (!cancelled) setLoadingClients(false); });
    return () => { cancelled = true; };
  }, [debounced, isAdmin]);

  const term = foldPalette(q.trim());
  const actions = QUICK
    .filter((a) => isAdmin || !a.admin)
    .filter((a) => !term || foldPalette(a.label).includes(term))
    .map((a) => ({ key: `q:${a.href}`, label: a.label, meta: "Acción rápida", href: withFinanceMonth(a.href) }));
  const pages = nav
    .filter((p) => !term || foldPalette(`${p.section} ${p.label}`).includes(term))
    .map((p) => ({ key: `p:${p.href}`, label: p.label, meta: p.section, href: withFinanceMonth(p.href) }));
  const clientItems = clients.map((c) => ({
    key: `c:${c.id}`,
    label: c.name,
    meta: c.phone ?? c.email,
    href: `${isAdmin ? "/admin/clientas" : "/staff/clientas"}?id=${encodeURIComponent(c.id)}`,
  }));
  const all = [...clientItems, ...actions, ...pages].slice(0, 14);
  const safeIdx = all.length ? Math.min(idx, all.length - 1) : 0;

  const pick = (href: string) => {
    onClose();
    navigate(href);
  };

  return (
    <Modal title="Ir rápido" onClose={onClose}>
      <div
        className="palette"
        onKeyDown={(e) => {
          if (!all.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setIdx((n) => (n + 1) % all.length); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((n) => (n - 1 + all.length) % all.length); }
          else if (e.key === "Enter") { e.preventDefault(); pick(all[safeIdx].href); }
        }}
      >
        <SearchField
          autoFocus
          placeholder="Buscar sección, acción o clienta…"
          label="Buscar sección, acción o clienta"
          value={q}
          onChange={(v) => { setQ(v); setIdx(0); }}
        />
        {loadingClients ? <p className="muted small">Buscando clientas…</p> : null}
        {all.length === 0 ? (
          <p className="muted">No hay coincidencias para “{q}”.</p>
        ) : (
          <ul className="palette-list" role="listbox" aria-label="Resultados rápidos">
            {all.map((item, i) => (
              <li key={item.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i === safeIdx}
                  className={i === safeIdx ? "palette-item on" : "palette-item"}
                  onMouseEnter={() => setIdx(i)}
                  onClick={() => pick(item.href)}
                >
                  <strong>{item.label}</strong>
                  <span className="muted small">{item.meta}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small palette-hint">Atajo de teclado: ⌘K / Ctrl+K · ↑↓ para moverte · Enter para abrir</p>
      </div>
    </Modal>
  );
}

// Two-step inline confirmation for destructive "Anular" actions: prevents
// accidental thumb taps while scrolling on a phone without needing a modal,
// and still preserves the undo toast after confirming.
export function VoidButton({ onConfirm, label = "Anular", ariaLabel }: { onConfirm: () => unknown; label?: string; ariaLabel?: string }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 5000);
    return () => window.clearTimeout(t);
  }, [armed]);
  if (!armed) {
    return <button type="button" className="link neg small" aria-label={ariaLabel} onClick={() => setArmed(true)}>{label}</button>;
  }
  return (
    <span className="void-confirm" role="group" aria-label="Confirmar anulación">
      <button type="button" className="secondary small danger-btn" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await onConfirm(); } finally { setBusy(false); setArmed(false); }
      }}>{busy ? "Anulando…" : "Sí, anular"}</button>
      <button type="button" className="link small" disabled={busy} onClick={() => setArmed(false)}>Cancelar</button>
    </span>
  );
}
