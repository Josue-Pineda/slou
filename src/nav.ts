import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

// In-app navigation for the work area (/admin, /staff): a click changes the
// page without reloading it, so the menu stays put, the session and config are
// not fetched again, and the change animates with a view transition. Links
// anywhere else (/sitio, /cuenta, /api downloads) keep a normal page load.

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => location.pathname + location.search;

/** The current path and query; components re-render when it changes. */
export const useLocation = () => useSyncExternalStore(subscribe, snapshot);

const inApp = (path: string) => path === "/admin" || path === "/staff" || path.startsWith("/admin/") || path.startsWith("/staff/");
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The page heading takes focus after a change, so a screen reader announces
// the new page and Tab starts from the top of it.
function focusHeading() {
  const h = document.querySelector<HTMLElement>(".page-head h1, main h1");
  if (!h) return;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

// Each history entry remembers its scroll position, so Back returns to where
// the list was, as a page load would, and its place in the history ("i"), so
// a Back/Forward knows which way to slide.
type Entry = { y?: number; i?: number };
const entry = () => (history.state ?? {}) as Entry;
let index = entry().i ?? 0;
const saveScroll = () => history.replaceState({ ...entry(), y: scrollY, i: index }, "");

function render(dir: "forward" | "back", update: () => void, y: number) {
  const apply = () => {
    flushSync(() => { update(); listeners.forEach((l) => l()); });
    scrollTo(0, y);
  };
  if (!document.startViewTransition || reduced() || document.visibilityState !== "visible") {
    apply();
    focusHeading();
    return;
  }
  document.documentElement.dataset.nav = dir;
  const t = document.startViewTransition(apply);
  t.finished.finally(() => {
    delete document.documentElement.dataset.nav;
    focusHeading();
  });
}

/** Go to a work-area page in place; any other URL loads normally. */
export function navigate(to: string, { replace = false } = {}) {
  const url = new URL(to, location.href);
  if (url.origin !== location.origin || !inApp(url.pathname)) {
    location.assign(url.href);
    return;
  }
  const next = url.pathname + url.search + url.hash;
  if (next === snapshot() + location.hash) return;
  saveScroll();
  render("forward", () => {
    if (!replace) index += 1;
    history[replace ? "replaceState" : "pushState"]({ y: 0, i: index }, "", next);
  }, 0);
}

let started = false;
/** Takes over link clicks and Back/Forward inside the work area. Call once. */
export function startNavigation() {
  if (started) return;
  started = true;
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a[href]");
    if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const url = new URL(a.href);
    if (url.origin !== location.origin || !inApp(url.pathname) || !inApp(location.pathname)) return;
    e.preventDefault();
    navigate(url.pathname + url.search + url.hash);
  });
  // The browser has already moved the URL: slide the way it went and restore
  // that entry's scroll.
  window.addEventListener("popstate", () => {
    if (!inApp(location.pathname)) { location.reload(); return; }
    const { y = 0, i = 0 } = entry();
    const dir = i < index ? "back" : "forward";
    index = i;
    render(dir, () => {}, y);
  });
  // Keep this entry's scroll current (debounced: Safari limits history writes).
  let t: ReturnType<typeof setTimeout> | undefined;
  addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(saveScroll, 200); }, { passive: true });
  history.scrollRestoration = "manual";
  saveScroll();
}
