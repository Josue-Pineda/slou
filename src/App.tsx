import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, setStudioBeds, type Card as CardData, type Config, type History, type User } from "./api";
import StaffLogin from "./StaffLogin";
import Login from "./Login";
import Register from "./Register";
import Recover from "./Recover";
import CardPage from "./Card";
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
import { ToastProvider, setSignedIn } from "./ui";
import Privacy from "./Privacy";
import StaffHome from "./StaffHome";
import PayrollPage from "./Payroll";
import SchedulePage from "./ScheduleBoard";
import BookingSettings from "./BookingSettings";
import Messages from "./Messages";

export default function App() {
  const path = window.location.pathname;
  const [config, setConfig] = useState<Config | null>(null);
  const [me, setMe] = useState<{ user: User; card: CardData; history: History | null } | null | undefined>(undefined);

  const justLoggedIn = useRef(false);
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
    api<Config>("/config").then((cfg) => { setStudioBeds(cfg.beds); setConfig(cfg); });
    refresh();
  }, [refresh]);

  if (path === "/privacidad") return <Privacy />;
  if (path === "/recuperar") return <Recover />;
  if (!config || me === undefined) return <main className="center muted">Cargando…</main>;

  const staffArea = path.startsWith("/staff") || path.startsWith("/admin");
  if (!me) {
    const entered = () => { justLoggedIn.current = true; refresh(); };
    if (staffArea) return <Login staff config={config} onLogin={entered} />;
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
  // Admins start on Negocio, reception on Mostrador. Only when entering (after
  // signing in, a bookmark, the home-screen icon, whose start_url is "/"), so an
  // admin can still open the Mostrador tab from inside the app.
  const entering = justLoggedIn.current || !document.referrer || new URL(document.referrer).origin !== location.origin;
  if (role === "admin" && entering && (path === "/" || path === "/staff")) {
    justLoggedIn.current = false;
    location.replace("/admin");
    return <main className="center muted">Cargando…</main>;
  }
  if (role === "staff" && entering && path === "/") {
    location.replace("/staff");
    return <main className="center muted">Cargando…</main>;
  }
  justLoggedIn.current = false;
  const work = (el: React.ReactNode) => <ToastProvider>{el}</ToastProvider>;
  const props = { user: me.user, onLogout: logout };
  setSignedIn(me.user);
  if (role !== "customer") {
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
    if (path === "/admin/equipo") return work(<Team {...props} />);
    if (path.startsWith("/admin/finanzas")) {
      const section = SECTIONS.find((s) => path === `/admin/finanzas/${s}`) ?? "resumen";
      return work(<Finance {...props} section={section} />);
    }
    if (path === "/admin/ventas") return work(<Dashboard {...props} />);
    if (path === "/admin/horario") return work(<SchedulePage {...props} />);
    if (path === "/admin/reservas") return work(<BookingSettings {...props} />);
    if (path === "/admin/pagos") return work(<PayrollPage {...props} />);
    if (path.startsWith("/admin")) return work(<Home {...props} />);
  }
  if (staffArea)
    return <StaffLogin config={config} onLogin={refresh} onLogout={logout} notice="Esta sesión es de una tarjeta de clienta, no de Front Desk." />;
  if (me.user.role !== "customer") return <StaffHome config={config} user={me.user} onLogout={logout} />;
  return <CardPage config={config} user={me.user} card={me.card} history={me.history} onRefresh={refresh} onLogout={logout} />;
}
