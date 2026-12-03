import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import "./styles.css";
import "./theme.css";
import { api, ApiError, setStudioBeds, type Card as CardData, type Config, type History, type User } from "./api";
import KioskSetup from "./KioskSetup";
import Kiosk from "./Kiosk";
import Login from "./Login";
import Register from "./Register";
import CardPage, { CUSTOMER_HOME } from "./Card";
import Staff from "./Staff";
import Today from "./Today";
import Dashboard from "./Dashboard";
import Customers from "./Customers";
import Finance, { SECTIONS } from "./Finance";
import Classes from "./Classes";
import Home from "./Home";
import Products from "./Products";
import ProductDetail from "./ProductDetail";
import Inventory from "./Inventory";
import Reports from "./Reports";
import Team from "./Team";
import AdminManagement from "./AdminManagement";
import Teacher from "./Teacher";
import { ToastProvider, setSignedIn } from "./ui";
import Privacy from "./Privacy";
import PurchaseDone from "./PurchaseDone";
import StaffHome from "./StaffHome";
import PayrollPage from "./Payroll";
import PayrollProjection from "./PayrollProjection";
import SchedulePage from "./ScheduleBoard";
import BookingSettings from "./BookingSettings";
import Messages from "./Messages";
import { startNavigation, useLocation } from "./nav";
import { startMotion } from "./motion";

export default function App() {
  // Work-area links change the page in place (nav.ts); this re-renders on each one.
  const path = useLocation().split("?")[0];
  const [config, setConfig] = useState<Config | null>(null);
  const [me, setMe] = useState<{ user: User; card: CardData; history: History | null } | null | undefined>(undefined);

  const justLoggedIn = useRef(false);
  const firstPath = useRef(path);
  const [registering, setRegistering] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setMe(await api<{ user: User; card: CardData; history: History | null }>("/me"));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else throw e;
    }
  }, []);

  useEffect(() => {
    startNavigation(); startMotion();
    // A shared kiosk device must recheck auth when restoring a cached staff page.
    const resume = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener("pageshow", resume);
    return () => window.removeEventListener("pageshow", resume);
  }, []);
  useEffect(() => {
    api<Config>("/config").then((cfg) => { setStudioBeds(cfg.beds); setConfig(cfg); });
    refresh();
  }, [refresh]);

  if (path === "/kiosco") return <Kiosk />;
  if (path === "/privacidad") return <Privacy />;
  if (path === "/compra") return <PurchaseDone />;
  if (!config || me === undefined) return <main className="center muted">Cargando…</main>;

  // "/" is the studio's door (Negocio or Mostrador by role); customers book on
  // the website or the iOS app, and keep a small account at /cuenta.
  const customerArea = path === CUSTOMER_HOME || path === "/entrar";
  const staffArea = !customerArea;
  if (!me) {
    const entered = () => { justLoggedIn.current = true; refresh(); };
    if (staffArea) return <Login staff teacher={path === "/maestros"} config={config} onLogin={entered} />;
    // Clients land on "Entrar" once a code or Apple is on; until then on the form, as before.
    const doors = config.login;
    const signInFirst = path === "/entrar" || !!(doors?.email || doors?.phone || doors?.appleWebClientId);
    if (signInFirst && !registering) return <Login config={config} onLogin={entered} onRegister={() => setRegistering(true)} />;
    return <Register config={config} onRegistered={refresh} onSignIn={doors?.google || doors?.email || doors?.phone ? () => (signInFirst ? setRegistering(false) : location.assign("/entrar")) : undefined} />;
  }

  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    setMe(null);
  };

  const role = me.user.role;
  const go = (to: string) => {
    justLoggedIn.current = false;
    location.replace(to);
    return <main className="center muted">Cargando…</main>;
  };
  // A customer who opens "/" (an old bookmark, a push from before /cuenta) or
  // just signed in goes to her account, keeping "?tab=…".
  if (role === "customer" && path !== CUSTOMER_HOME) return go(`${CUSTOMER_HOME}${location.search}`);
  // Admins start on Negocio, reception on Mostrador. "/staff" only when entering
  // (after signing in, a bookmark), so an admin can still open the Mostrador tab.
  // Only the first page of a visit counts: later in-app changes keep the referrer.
  const entering = justLoggedIn.current || (path === firstPath.current && (!document.referrer || new URL(document.referrer).origin !== location.origin));
  if (role === "admin" && (path === "/" || path === "/entrar" || (entering && path === "/staff"))) return go("/admin");
  if (role === "staff" && (path === "/" || path === "/entrar")) return go("/staff");
  justLoggedIn.current = false;
  // Keyed by path: each page mounts fresh and loads its own data, as after a page load.
  const work = (el: React.ReactNode) => <ToastProvider><Fragment key={path}>{el}</Fragment></ToastProvider>;
  const props = { user: me.user, onLogout: logout };
  setSignedIn(me.user);
  if (role === "teacher") {
    if (path !== "/maestros") return go("/maestros");
    return work(<Teacher {...props} />);
  }
  if (role !== "customer") {
    if (path === "/staff/kiosco") return work(<KioskSetup />);
    if (path === "/staff/hoy") return work(<Today {...props} />);
    if (path === "/staff/productos" || path === "/admin/productos") return work(<Products {...props} />);
    if (path.startsWith("/staff/productos/")) return work(<ProductDetail id={decodeURIComponent(path.split("/")[3])} {...props} />);
    if (path === "/staff/inventario") return work(<Inventory {...props} />);
    if (path === "/staff/reportes") return work(<Reports {...props} />);
    if (path === "/staff/clientas") return work(<Customers {...props} />);
    if (path === "/staff/clases") return work(<Classes {...props} />);
    if (path === "/staff/mensajes") return work(<Messages {...props} />);
    if (path.startsWith("/staff")) return work(<Staff {...props} />);
  }
  if (role === "admin") {
    if (path === "/admin/clientas") return work(<Customers {...props} />);
    if (path === "/admin/catalogos") return work(<AdminManagement {...props} />);
    if (path === "/admin/equipo") return work(<Team {...props} />);
    if (path.startsWith("/admin/finanzas")) {
      const section = SECTIONS.find((s) => path === `/admin/finanzas/${s}`) ?? "resumen";
      return work(<Finance {...props} section={section} />);
    }
    if (path === "/admin/ventas") return work(<Dashboard {...props} />);
    if (path === "/admin/horario") return work(<SchedulePage {...props} />);
    if (path === "/admin/reservas") return work(<BookingSettings {...props} />);
    if (path === "/admin/pagos") return work(<PayrollPage {...props} />);
    if (path === "/admin/pagos/simulador") return work(<PayrollProjection {...props} />);
    if (path.startsWith("/admin")) return work(<Home {...props} />);
  }
  if (role !== "customer") return <StaffHome config={config} user={me.user} onLogout={logout} />;
  return <CardPage user={me.user} onLogout={logout} />;
}
