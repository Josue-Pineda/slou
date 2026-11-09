import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Site, { SITE_BASE } from "./site/Site";
import "@fontsource/bagel-fat-one/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "@fontsource-variable/manrope/index.css";
import "./styles.css";
import "./theme.css";
import { installMasonry } from "./masonry";

installMasonry();

// The public website lives next to the app; it needs no session.
const path = window.location.pathname;
const isSite = path === SITE_BASE || path.startsWith(`${SITE_BASE}/`);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isSite ? <Site path={path} /> : <App />}
  </StrictMode>,
);
