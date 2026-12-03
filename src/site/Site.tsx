import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { ArrowUpRight, Users, Clock3, MapPin, MessageCircle } from "lucide-react";
import { mxn } from "../api";
import { Logo } from "../Logo";
import { ABOUT, CLASSES, CLUB, FACTS, FAQ, LINKS, LOCATION, PACK_BADGE, SECTION_TITLE } from "./content";
import "./site.css";
import { clock } from "../time";
import { startCheckout, useCheckoutReturn } from "../Buy";

// The public website, replacing the storefront Fitune hosts at sloustudio.com.mx.
// Three pages under /sitio: Inicio, Horario and Comprar. It reads the app's own
// catalog, timetable and booking rules, so there is never a second place to update.

interface Pack { id: string; name: string; priceCents: number; credits: number | null; days: number | null; description: string | null; section: "new" | "more" | "club"; buyUrl: string; checkout?: boolean }
interface SiteData { beds?: number; cancelHours?: number; packages: Pack[]; booking: { inApp: boolean; url: string } }
interface Klass { date: string; time: string; name: string; teacher: string; free: number }
interface RouteState { path: string; search: string }

export const SITE_BASE = "/sitio";
const STUDIO_TZ = "America/Mexico_City";
const PAGES = [
  { href: SITE_BASE, label: "Inicio" },
  { href: `${SITE_BASE}/horario`, label: "Horario" },
  { href: `${SITE_BASE}/comprar`, label: "Comprar" },
];

async function getJson<T>(path: string): Promise<T> {
  const r = await fetch(`/api${path}`);
  if (!r.ok) throw new Error(String(r.status));
  return r.json() as Promise<T>;
}

function useSite() {
  const [data, setData] = useState<SiteData | null>(null);
  useEffect(() => {
    getJson<SiteData>("/site")
      .then(setData)
      .catch(() => setData({ beds: 6, cancelHours: 12, packages: [], booking: { inApp: false, url: "https://my.fitune.io/slou-studio/activities" } }));
  }, []);
  return data;
}

function SitePicture({
  base,
  widths,
  sizes,
  width,
  height,
  alt,
  priority = false,
}: {
  base: string;
  widths: number[];
  sizes: string;
  width: number;
  height: number;
  alt: string;
  priority?: boolean;
}) {
  return (
    <picture>
      <source type="image/webp" srcSet={widths.map((w) => `${base}-${w}.webp ${w}w`).join(", ")} sizes={sizes} />
      <img
        src={`${base}.jpg`}
        alt={alt}
        width={width}
        height={height}
        {...(priority ? { fetchPriority: "high" as const, decoding: "sync" as const } : { loading: "lazy" as const, decoding: "async" as const })}
      />
    </picture>
  );
}

function SiteLink({
  href,
  onGo,
  className,
  ariaCurrent,
  ariaLabel,
  children,
}: {
  href: string;
  onGo: (href: string) => void;
  className?: string;
  ariaCurrent?: "page";
  ariaLabel?: string;
  children: React.ReactNode;
}) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onGo(href);
  };
  return (
    <a href={href} onClick={click} className={className} aria-current={ariaCurrent} aria-label={ariaLabel}>
      {children}
    </a>
  );
}

export default function Site({ path: initialPath }: { path: string }) {
  const [route, setRoute] = useState<RouteState>(() => ({
    path: initialPath.replace(/\/+$/, "") || SITE_BASE,
    search: window.location.search,
  }));
  const site = useSite();

  const go = useCallback((href: string) => {
    const url = new URL(href, window.location.origin);
    const next: RouteState = { path: url.pathname.replace(/\/+$/, "") || SITE_BASE, search: url.search };
    if (next.path === route.path && next.search === route.search) return;
    history.pushState(null, "", url.pathname + url.search + url.hash);
    const update = () => {
      setRoute(next);
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
    if (!reduce && typeof vt === "function") vt.call(document, update);
    else update();
  }, [route.path, route.search]);

  useEffect(() => {
    const onPop = () => {
      setRoute({
        path: window.location.pathname.replace(/\/+$/, "") || SITE_BASE,
        search: window.location.search,
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const page = route.path;
  useEffect(() => {
    const title = page.endsWith("/comprar") ? "Paquetes y membresías" : page.endsWith("/horario") ? "Horario de clases" : "Reformer Pilates CDMX";
    document.title = `SLOU Studio · ${title}`;
  }, [page]);

  return (
    <div className="site">
      <div className="site-bar-wrap">
        <header className="site-bar">
          <a href="#site-main" className="site-skip sr-only">Saltar al contenido</a>
          <SiteLink href={SITE_BASE} onGo={go} className="site-brand" ariaLabel="SLOU Studio, inicio"><Logo name="SLOU" small /></SiteLink>
          <nav aria-label="Secciones">
            {PAGES.map((p) => (
              <SiteLink key={p.href} href={p.href} onGo={go} ariaCurrent={page === p.href ? "page" : undefined}>
                {p.label}
              </SiteLink>
            ))}
          </nav>
          <a className="site-account" href="/cuenta">Mi cuenta</a>
        </header>
      </div>
      <main>
        {page.endsWith("/comprar") ? (
          <Buy site={site} />
        ) : page.endsWith("/horario") ? (
          <Schedule site={site} search={route.search} />
        ) : (
          <HomePage site={site} onGo={go} />
        )}
      </main>
      <footer className="site-foot site-deferred">
        <Logo name="SLOU" small />
        <p>Reformer Pilates · <span lang="en">Breathe. Align. Move SLOU</span></p>
        <p className="site-foot-addr">{LOCATION.street} · {LOCATION.neighborhood}</p>
        <nav aria-label="Redes y ubicación">
          <a href={LINKS.whatsapp} target="_blank" rel="noopener">WhatsApp</a>
          <a href={LINKS.instagram} target="_blank" rel="noopener">Instagram</a>
          <a href={LINKS.tiktok} target="_blank" rel="noopener">TikTok</a>
          <a href={LINKS.map} target="_blank" rel="noopener">Ubicación</a>
          <a href="/privacidad">Aviso de privacidad</a>
        </nav>
      </footer>
    </div>
  );
}

function BookButton({ site, label = "Reservar", className = "site-btn", ariaLabel }: { site: SiteData | null; label?: string; className?: string; ariaLabel?: string }) {
  if (!site) return <span className={`${className} is-loading`}>{label}</span>;
  return <a className={className} href={site.booking.url} aria-label={ariaLabel} {...(site.booking.inApp ? {} : { target: "_blank", rel: "noopener" })}>{label}</a>;
}

function HomePage({ site, onGo }: { site: SiteData | null; onGo: (href: string) => void }) {
  const firstTime = site?.packages.find((p) => p.section === "new");
  const beds = site?.beds ?? 6;
  const cancelHours = site?.cancelHours ?? 12;
  const faqs = useMemo(() => FAQ(cancelHours, beds), [cancelHours, beds]);

  return (
    <>
      <section className="site-hero">
        <SitePicture
          base="/site/hero"
          widths={[640, 1200, 2000]}
          sizes="100vw"
          width={2000}
          height={1125}
          alt="El estudio de SLOU con sus equipos de Reformer"
          priority
        />
        <div className="site-hero-text">
          <p className="site-kicker">Reformer Pilates · Ciudad de México</p>
          <h1 id="site-main" tabIndex={-1}>SLOU Studio</h1>
          <p className="site-hero-slogan" lang="en">Breathe. Align. Move SLOU</p>
          <div className="site-actions">
            <SiteLink className="site-btn tan" href={`${SITE_BASE}/comprar`} onGo={onGo}>
              {firstTime ? `Tu primera clase · ${mxn(firstTime.priceCents)}` : "¡Únete a SLOU!"}
            </SiteLink>
            <SiteLink className="site-btn ghost" href={`${SITE_BASE}/horario`} onGo={onGo}>
              Ver horario <ArrowUpRight aria-hidden="true" />
            </SiteLink>
          </div>
        </div>
      </section>
      <div className="site-band">
        <ul role="list" aria-label="SLOU en breve">{FACTS(beds).map((f) => <li key={f}>{f}</li>)}</ul>
      </div>

      <section className="site-section site-about">
        <p className="site-kicker">Nosotros</p>
        <h2>{ABOUT.title}</h2>
        <div className="site-about-text">
          {ABOUT.body.map((t) => <p key={t}>{t}</p>)}
          <p className="site-sign" lang="en">{ABOUT.sign}</p>
        </div>
      </section>

      <div className="site-full cafe site-deferred">
        <section className="site-section">
          <p className="site-kicker">#SLOUCLUB</p>
          <h2>SLOU <span>Club</span></h2>
          <p className="site-lead">Empieza con tu primera clase o quédate todo el mes.</p>
          <div className="site-club">
            {CLUB.map((c) => {
              const pack = site?.packages.find((p) => p.name.toLowerCase() === c.name.toLowerCase());
              const external = Boolean(pack && !pack.checkout);
              return (
                <article key={c.name} className="site-card">
                  <SitePicture
                    base={c.image}
                    widths={[640, 1200]}
                    sizes="(max-width: 760px) 100vw, 540px"
                    width={1200}
                    height={675}
                    alt=""
                  />
                  <div className="site-card-body">
                    <h3>{c.name}</h3>
                    <p>{c.text}</p>
                    <footer className="site-card-foot">
                      {pack ? <strong className="site-price">{mxn(pack.priceCents)}</strong> : <span />}
                      {external ? (
                        <a className="site-btn small" aria-label={`Comprar ${c.name}`} href={pack!.buyUrl} target="_blank" rel="noopener">Comprar</a>
                      ) : (
                        <SiteLink className="site-btn small" ariaLabel={`Comprar ${c.name}`} href={`${SITE_BASE}/comprar`} onGo={onGo}>Comprar</SiteLink>
                      )}
                    </footer>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>

      <div className="site-full white site-deferred">
        <section className="site-section">
          <p className="site-kicker">Nuestras clases</p>
          <h2>Cinco formas de moverte</h2>
          <div className="site-classes">
            {CLASSES.map((k) => (
              <article key={k.key} className="site-class">
                <SitePicture
                  base={k.image}
                  widths={[640, 1200]}
                  sizes="(max-width: 760px) 100vw, 360px"
                  width={1120}
                  height={630}
                  alt=""
                />
                <div className="site-class-body">
                  <h3>{k.name} <span className="site-level">{k.level}</span></h3>
                  <p>{k.text}</p>
                  {k.note ? <p className="site-note">{k.note}</p> : null}
                  <SiteLink
                    className="site-class-link"
                    href={`${SITE_BASE}/horario?clase=${encodeURIComponent(k.name)}`}
                    onGo={onGo}
                  >
                    Ver horarios de {k.name} <ArrowUpRight aria-hidden="true" />
                  </SiteLink>
                </div>
              </article>
            ))}
          </div>
          <div className="site-center"><BookButton site={site} label="Reserva tu clase" /></div>
        </section>
      </div>

      <section className="site-section site-visit site-deferred" aria-labelledby="site-visit-heading">
        <div className="site-visit-grid">
          <div className="site-location-card">
            <p className="site-kicker">Visítanos</p>
            <h2 id="site-visit-heading">Ubicación y contacto</h2>
            <address className="site-address">
              <strong>{LOCATION.street}</strong>
              <span>{LOCATION.neighborhood}</span>
            </address>
            <p className="site-muted">{LOCATION.note}</p>
            <div className="site-visit-actions">
              <a className="site-btn" href={LINKS.whatsapp} target="_blank" rel="noopener">
                <MessageCircle aria-hidden="true" /> Escríbenos por WhatsApp
              </a>
              <a className="site-btn outline" href={LOCATION.map} target="_blank" rel="noopener">
                <MapPin aria-hidden="true" /> Cómo llegar
              </a>
            </div>
            <p className="site-muted small">WhatsApp del estudio: {LOCATION.whatsappLabel}</p>
          </div>

          <section className="site-faq" aria-labelledby="site-faq-heading">
            <p className="site-kicker">Antes de tu clase</p>
            <h2 id="site-faq-heading">Preguntas frecuentes</h2>
            <div className="site-faq-list">
              {faqs.map((item) => (
                <details key={item.q} className="site-details site-faq-item">
                  <summary className="site-faq-summary">{item.q}</summary>
                  <div className="site-faq-answer"><p>{item.a}</p></div>
                </details>
              ))}
            </div>
          </section>
        </div>
      </section>

      <div className="site-cta site-deferred">
        <section className="site-section">
          <div>
            <p className="site-kicker">{firstTime ? `Tu primera clase · ${mxn(firstTime.priceCents)}` : "Reformer Pilates"}</p>
            <h2>Muévete con intención. Ven a conocer SLOU.</h2>
          </div>
          <div className="site-actions">
            <SiteLink className="site-btn" href={`${SITE_BASE}/comprar`} onGo={onGo}>Ver paquetes</SiteLink>
            <SiteLink className="site-btn outline" href={`${SITE_BASE}/horario`} onGo={onGo}>Ver horario</SiteLink>
          </div>
        </section>
      </div>
    </>
  );
}

const hhmm = (t: string) => clock(t);
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { weekday: "short", timeZone: STUDIO_TZ });

function matchesClass(className: string, filter: string) {
  if (filter === "Todas") return true;
  const a = className.toLowerCase();
  const b = filter.toLowerCase();
  return a === b || a.includes(b);
}

function Schedule({ site, search }: { site: SiteData | null; search: string }) {
  const requested = useMemo(() => new URLSearchParams(search).get("clase")?.trim() || "", [search]);
  const [classes, setClasses] = useState<Klass[] | null>(null);
  const [beds, setBeds] = useState(6);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState(requested || "Todas");
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    setFilter(requested || "Todas");
    setSelected(null);
  }, [requested]);

  const load = useCallback(() => {
    setError(false);
    getJson<{ beds: number; classes: Klass[] }>("/site/schedule")
      .then((d) => { setBeds(d.beds); setClasses(d.classes); })
      .catch(() => setError(true));
  }, []);
  useEffect(load, [load]);

  const today = new Date().toLocaleDateString("en-CA", { timeZone: STUDIO_TZ });
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10)),
    [today],
  );
  const names = useMemo(() => [...new Set((classes ?? []).map((k) => k.name))], [classes]);
  const filterChips = useMemo(() => {
    const base = ["Todas", ...names];
    if (filter !== "Todas" && !base.some((n) => n.toLowerCase() === filter.toLowerCase())) base.splice(1, 0, filter);
    return base;
  }, [names, filter]);

  const firstDayWithClasses = useMemo(() => {
    if (!classes) return today;
    return days.find((d) => classes.some((k) => k.date === d && matchesClass(k.name, filter))) ?? today;
  }, [classes, days, filter, today]);

  const activeDay = selected ?? firstDayWithClasses;

  return (
    <section className="site-section site-schedule">
      <p className="site-kicker">Tu tiempo, tu práctica</p>
      <div className="site-schedule-title">
        <h1 id="site-main" tabIndex={-1}>Horario de clases</h1>
        <span><Clock3 aria-hidden="true" />50 min <Users aria-hidden="true" />{beds} lugares</span>
      </div>
      <div className="site-filters" role="group" aria-label="Tipo de clase">
        {filterChips.map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={filter.toLowerCase() === name.toLowerCase()}
            onClick={() => { setFilter(name); setSelected(null); }}
          >
            {name}
          </button>
        ))}
      </div>
      {error ? (
        <div className="site-error-box" role="alert">
          <p>No pudimos cargar el horario.</p>
          <button type="button" className="site-btn small" onClick={load}>Reintentar</button>
        </div>
      ) : !classes ? (
        <div className="site-week site-skeleton-grid" aria-busy="true" aria-label="Cargando horario">
          {days.map((d, idx) => (
            <div key={d} className={`site-week-day${idx === 0 ? " is-selected" : ""}`}>
              <div className="site-skel site-skel-head" />
              <div className="site-skel site-skel-card" />
              <div className="site-skel site-skel-card" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="site-date-strip" role="group" aria-label="Día de clase">
            {days.map((d) => {
              const hasAny = classes.some((k) => k.date === d && matchesClass(k.name, filter));
              return (
                <button
                  type="button"
                  key={d}
                  className={hasAny ? "has-classes" : undefined}
                  aria-pressed={d === activeDay}
                  onClick={() => setSelected(d)}
                >
                  <span>{weekday(d)}</span>
                  <strong>{Number(d.slice(8))}</strong>
                  <span className="site-date-dot" aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <div className="site-week">
            {days.map((d) => {
              const list = classes.filter((k) => k.date === d && matchesClass(k.name, filter));
              return (
                <section key={d} className={`site-week-day${d === activeDay ? " is-selected" : ""}${d === today ? " is-today" : ""}`}>
                  <h2><span>{weekday(d)}</span><strong>{Number(d.slice(8))}</strong></h2>
                  {list.length ? list.map((k, i) => (
                    <article key={`${k.time}-${i}`} className={`site-session${k.free === 0 ? " is-full" : ""}`}>
                      <time dateTime={`${d}T${k.time}`}>{hhmm(k.time)}</time>
                      <h3>{k.name}</h3>
                      <p>con {k.teacher}</p>
                      <span className="site-session-spots">{k.free > 0 ? `${k.free} ${k.free === 1 ? "lugar disponible" : "lugares disponibles"}` : "Completa"}</span>
                      <BookButton
                        site={site}
                        className={`site-session-book${k.free === 0 ? " is-full-btn" : ""}`}
                        label={k.free > 0 ? "Reservar" : "Ver clase"}
                        ariaLabel={`${k.free > 0 ? "Reservar" : "Ver clase"} ${k.name} a las ${hhmm(k.time)}`}
                      />
                    </article>
                  )) : <p className="site-week-empty">Sin clases{filter !== "Todas" ? ` de ${filter}` : ""}</p>}
                </section>
              );
            })}
          </div>
        </>
      )}
      <div className="site-center"><BookButton site={site} label="Reservar mi próxima clase" /></div>
    </section>
  );
}

function Buy({ site }: { site: SiteData | null }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const back = useCheckoutReturn();
  // Paid here (Stripe Checkout) when the package is sold online; otherwise Fitune.
  const buy = async (id: string) => {
    setBusy(id); setMsg(null);
    const err = await startCheckout(id, "site");
    if (err) { setMsg(err); setBusy(null); }
  };
  if (!site) {
    return (
      <section className="site-section" aria-busy="true" aria-label="Cargando paquetes">
        <p className="site-kicker">Comprar</p>
        <h1 id="site-main" tabIndex={-1} className="site-buy-title">Paquetes y membresías</h1>
        <div className="site-packs-grid">
          <div className="site-skel site-skel-pack" />
          <div className="site-skel site-skel-pack" />
          <div className="site-skel site-skel-pack" />
        </div>
      </section>
    );
  }
  return (
    <section className="site-section">
      <p className="site-kicker">Comprar</p>
      <h1 id="site-main" tabIndex={-1} className="site-buy-title">Paquetes y membresías</h1>
      {back === "ok" ? <p className="site-notice" role="status">¡Gracias! Tu pago se recibió. Tu paquete ya está en tu cuenta: <a href="/cuenta">reserva tu clase</a>.</p> : null}
      {back === "cancelada" ? <p className="site-notice" role="status">No se hizo ningún cargo. Puedes intentarlo cuando quieras.</p> : null}
      {msg ? <p className="site-notice" role="alert">{msg}</p> : null}
      {(Object.keys(SECTION_TITLE) as (keyof typeof SECTION_TITLE)[]).map((s) => {
        const list = site.packages.filter((p) => p.section === s);
        if (!list.length) return null;
        return (
          <section key={s} className="site-packs">
            <h2>{SECTION_TITLE[s]}</h2>
            <div className="site-packs-grid">
              {list.map((p) => {
                const badge = PACK_BADGE[p.name.toLowerCase()];
                const perClass = p.credits && p.credits > 1 ? Math.round(p.priceCents / p.credits) : null;
                return (
                  <article key={p.id} className={`site-pack${badge ? ` is-featured-${badge.tone}` : ""}`}>
                    <div className="site-pack-head">
                      <h3>{p.name}</h3>
                      {badge ? <span className={`site-pack-badge ${badge.tone}`}>{badge.label}</span> : null}
                    </div>
                    <p className="site-muted">
                      {p.credits ? `${p.credits} ${p.credits === 1 ? "clase" : "clases"}` : "Una clase al día"}
                      {p.days ? ` · vigencia ${p.days} días` : ""}
                    </p>
                    {perClass ? <p className="site-per-class">{mxn(perClass)} por clase</p> : null}
                    {p.description ? (
                      <details className="site-details">
                        <summary className="site-more">¿Qué incluye?</summary>
                        <div className="site-desc">{p.description.split(/\n+/).map((t) => <p key={t}>{t}</p>)}</div>
                      </details>
                    ) : null}
                    <footer className="site-pack-foot">
                      <strong className="site-price">{mxn(p.priceCents)}</strong>
                      {p.checkout
                        ? <button type="button" className="site-btn small" aria-label={`Comprar ${p.name}`} disabled={busy !== null} onClick={() => buy(p.id)}>{busy === p.id ? "Abriendo…" : "Comprar"}</button>
                        : <a className="site-btn small" aria-label={`Comprar ${p.name}`} href={p.buyUrl} target="_blank" rel="noopener">Comprar</a>}
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      <div className="site-buy-help">
        <p className="site-muted small">Los paquetes son individuales: las clases no se comparten ni se transfieren.</p>
        <a className="site-btn outline small" href={LOCATION.whatsappUrl("Hola SLOU, tengo una duda para elegir mi paquete.")} target="_blank" rel="noopener">
          <MessageCircle aria-hidden="true" /> ¿Dudas? Escríbenos por WhatsApp
        </a>
      </div>
    </section>
  );
}
