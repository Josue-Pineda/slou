import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/bagel-fat-one/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource-variable/manrope/index.css";
import "./styles.css";

const SITE_BASE = "/sitio";
// The public website lives next to the app; it needs no session and loads its own chunk.
const path = window.location.pathname;
const isSite = path === SITE_BASE || path.startsWith(`${SITE_BASE}/`);

const Site = lazy(() => import("./site/Site"));
const App = lazy(async () => {
  const [{ installMasonry }, { installResponsiveTables }, mod] = await Promise.all([
    import("./masonry"),
    import("./responsiveTables"),
    import("./App"),
  ]);
  installMasonry();
  installResponsiveTables();
  return mod;
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={<main className="center muted">Cargando…</main>}>
      {isSite ? <Site path={path} /> : <App />}
    </Suspense>
  </StrictMode>,
);
