import { Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import "./styles.css";
import "./theme.css";
import { api, ApiError, setStudioBeds, type Card as CardData, type Config, type History, type User } from "./api";
import { Loading, ToastProvider, setSignedIn } from "./ui";
import type { Section } from "./Finance";
import { startNavigation, useLocation } from "./nav";
import { startMotion } from "./motion";

// Route modules load on demand so opening Inicio, Nueva venta, or /cuenta stays light on mobile.
const KioskSetup = lazy(() => import("./KioskSetup"));
const Kiosk = lazy(() => import("./Kiosk"));
const Login = lazy(() => import("./Login"));
const Register = lazy(() => import("./Register"));
const CardPage = lazy(() => import("./Card"));
const Staff = lazy(() => import("./Staff"));
const Today = lazy(() => import("./Today"));
const Dashboard = lazy(() => import("./Dashboard"));
const Customers = lazy(() => import("./Customers"));
const Finance = lazy(() => import("./Finance"));
const Classes = lazy(() => import("./Classes"));
const Home = lazy(() => import("./Home"));
const Products = lazy(() => import("./Products"));
const ProductDetail = lazy(() => import("./ProductDetail"));
const Inventory = lazy(() => import("./Inventory"));
const Reports = lazy(() => import("./Reports"));
const Team = lazy(() => import("./Team"));
const AdminManagement = lazy(() => import("./AdminManagement"));
const Teacher = lazy(() => import("./Teacher"));
const Privacy = lazy(() => import("./Privacy"));
const PurchaseDone = lazy(() => import("./PurchaseDone"));
const StaffHome = lazy(() => import("./StaffHome"));
const PayrollPage = lazy(() => import("./Payroll"));
const PayrollProjection = lazy(() => import("./PayrollProjection"));
const SchedulePage = lazy(() => import("./ScheduleBoard"));
const BookingSettings = lazy(() => import("./BookingSettings"));
const Messages = lazy(() => import("./Messages"));

const CUSTOMER_HOME = "/cuenta";
const FINANCE_SECTIONS: Section[] = ["maestras", "ingresos", "gastos", "plataformas", "facturas"];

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

  const wrap = (el: React.ReactNode) => (
    <Suspense fallback={<main className="center muted"><Loading /></main>}>{el}</Suspense>
  );

  if (path === "/kiosco") return wrap(<Kiosk />);
  if (path === "/privacidad") return wrap(<Privacy />);
  if (path === "/compra") return wrap(<PurchaseDone />);
  if (!config || me === undefined) return <main className="center muted">Cargando…</main>;

  // "/" is the studio's door (Negocio or Mostrador by role); customers book on
  // the website or the iOS app, and keep a small account at /cuenta.
  const customerArea = path === CUSTOMER_HOME || path === "/entrar";
  const staffArea = !customerArea;
  if (!me) {
    const entered = () => { justLoggedIn.current = true; refresh(); };
    if (staffArea) return wrap(<Login staff teacher={path === "/maestros"} config={config} onLogin={entered} />);
    // Clients land on "Entrar" once a code or Apple is on; until then on the form, as before.
    const doors = config.login;
    const hasVerifiedDoor = !!(doors?.email || doors?.phone || doors?.google || doors?.appleWebClientId);
    const signInFirst = path === "/entrar" || hasVerifiedDoor;
    if (signInFirst && !registering) return wrap(<Login config={config} onLogin={entered} onRegister={hasVerifiedDoor ? undefined : () => setRegistering(true)} />);
    return wrap(<Register config={config} onRegistered={refresh} onSignIn={hasVerifiedDoor ? () => (signInFirst ? setRegistering(false) : location.assign("/entrar")) : undefined} />);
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
  const work = (el: React.ReactNode) => (
    <ToastProvider>
      <Suspense fallback={<main className="center muted"><Loading /></main>}>
        <Fragment key={path}>{el}</Fragment>
      </Suspense>
    </ToastProvider>
  );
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
      const section = FINANCE_SECTIONS.find((s) => path === `/admin/finanzas/${s}`) ?? "resumen";
      return work(<Finance {...props} section={section} />);
    }
    if (path === "/admin/ventas") return work(<Dashboard {...props} />);
    if (path === "/admin/horario") return work(<SchedulePage {...props} />);
    if (path === "/admin/reservas") return work(<BookingSettings {...props} />);
    if (path === "/admin/pagos") return work(<PayrollPage {...props} />);
    if (path === "/admin/pagos/simulador") return work(<PayrollProjection {...props} />);
    if (path.startsWith("/admin")) return work(<Home {...props} />);
  }
  if (role !== "customer") return wrap(<StaffHome config={config} user={me.user} onLogout={logout} />);
  return wrap(<CardPage user={me.user} onLogout={logout} />);
}
