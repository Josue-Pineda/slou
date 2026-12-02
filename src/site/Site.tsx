import { useEffect, useState } from "react";
import { ArrowUpRight, Users, Clock3 } from "lucide-react";
import { mxn } from "../api";
import { Logo } from "../Logo";
import { ABOUT, CLASSES, CLUB, FACTS, LINKS, SECTION_TITLE } from "./content";
import "./site.css";
import { clock } from "../time";
import { startCheckout, useCheckoutReturn } from "../Buy";

// The public website, replacing the storefront Fitune hosts at sloustudio.com.mx.
// Three pages under /sitio: Inicio, Horario and Comprar. It reads the app's own
// catalog and timetable, so it never needs a second place to update prices.

interface Pack { id: string; name: string; priceCents: number; credits: number | null; days: number | null; description: string | null; section: "new" | "more" | "club"; buyUrl: string; checkout?: boolean }
interface SiteData { beds?: number; packages: Pack[]; booking: { inApp: boolean; url: string } }
interface Klass { date: string; time: string; name: string; teacher: string; free: number }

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
  useEffect(() => { getJson<SiteData>("/site").then(setData).catch(() => setData({ packages: [], booking: { inApp: false, url: "https://my.fitune.io/slou-studio/activities" } })); }, []);
  return data;
}

export default function Site({ path }: { path: string }) {
  const page = path.replace(/\/+$/, "") || SITE_BASE;
  const site = useSite();
  useEffect(() => {
    const title = page.endsWith("/comprar") ? "Comprar" : page.endsWith("/horario") ? "Horario" : "Reformer Pilates";
    document.title = `SLOU Studio · ${title}`;
  }, [page]);
  return (
    <div className="site">
      <div className="site-bar-wrap">
        <header className="site-bar">
          <a href="#site-main" className="site-skip sr-only">Saltar al contenido</a>
          <a href={SITE_BASE} className="site-brand" aria-label="SLOU Studio, inicio"><Logo name="SLOU" small /></a>
          <nav aria-label="Secciones">
            {PAGES.map((p) => <a key={p.href} href={p.href} aria-current={page === p.href ? "page" : undefined}>{p.label}</a>)}
          </nav>
          <a className="site-account" href="/cuenta">Mi cuenta</a>
        </header>
      </div>
      <main>
        {page.endsWith("/comprar") ? <Buy site={site} /> : page.endsWith("/horario") ? <Schedule site={site} /> : <HomePage site={site} />}
      </main>
      <footer className="site-foot site-deferred">
        <Logo name="SLOU" small />
        <p>Reformer Pilates · <span lang="en">Breathe. Align. Move SLOU</span></p>
        <nav aria-label="Redes y ubicación">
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

function HomePage({ site }: { site: SiteData | null }) {
  const firstTime = site?.packages.find((p) => p.section === "new");
  return (
    <>
      <section className="site-hero">
        <img src="/site/hero.jpg" alt="El estudio de SLOU con sus equipos de Reformer" width={2000} height={1125} fetchPriority="high" decoding="sync" />
        <div className="site-hero-text">
          <p className="site-kicker">Reformer Pilates · Ciudad de México</p>
          <h1 id="site-main" tabIndex={-1}>SLOU Studio</h1>
          <p className="site-hero-slogan" lang="en">Breathe. Align. Move SLOU</p>
          <div className="site-actions">
            <a className="site-btn tan" href={`${SITE_BASE}/comprar`}>{firstTime ? `Tu primera clase · ${mxn(firstTime.priceCents)}` : "¡Únete a SLOU!"}</a>
            <a className="site-btn ghost" href={`${SITE_BASE}/horario`}>Ver horario <ArrowUpRight aria-hidden="true" /></a>
          </div>
        </div>
      </section>
      <div className="site-band">
        <ul role="list" aria-label="SLOU en breve">{FACTS(site?.beds ?? 6).map((f) => <li key={f}>{f}</li>)}</ul>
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
              return (
                <article key={c.name} className="site-card">
                  <img src={c.image} alt="" width={1200} height={675} loading="lazy" decoding="async" />
                  <div className="site-card-body">
                    <h3>{c.name}</h3>
                    <p>{c.text}</p>
                    <footer className="site-card-foot">
                      {pack ? <strong className="site-price">{mxn(pack.priceCents)}</strong> : <span />}
                      <a className="site-btn small" aria-label={`Comprar ${c.name}`} href={pack && !pack.checkout ? pack.buyUrl : `${SITE_BASE}/comprar`} {...(pack && !pack.checkout ? { target: "_blank", rel: "noopener" } : {})}>Comprar</a>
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
                <img src={k.image} alt="" width={1120} height={630} loading="lazy" decoding="async" />
                <div>
                  <h3>{k.name} <span className="site-level">{k.level}</span></h3>
                  <p>{k.text}</p>
                  {k.note ? <p className="site-note">{k.note}</p> : null}
                </div>
              </article>
            ))}
          </div>
          <div className="site-center"><BookButton site={site} label="Reserva tu clase" /></div>
        </section>
      </div>

      <div className="site-cta site-deferred">
        <section className="site-section">
          <div>
            <p className="site-kicker">{firstTime ? `Tu primera clase · ${mxn(firstTime.priceCents)}` : "Reformer Pilates"}</p>
            <h2>Muévete con intención. Ven a conocer SLOU.</h2>
          </div>
          <div className="site-actions">
            <a className="site-btn" href={`${SITE_BASE}/comprar`}>Ver paquetes</a>
            <a className="site-btn outline" href={`${SITE_BASE}/horario`}>Ver horario</a>
          </div>
        </section>
      </div>
    </>
  );
}

const hhmm = (t: string) => clock(t);
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es-MX", { weekday: "short", timeZone: STUDIO_TZ });

function Schedule({ site }: { site: SiteData | null }) {
  const [classes, setClasses] = useState<Klass[] | null>(null);
  const [beds, setBeds] = useState(6);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState("Todas");
  const [selected, setSelected] = useState<string | null>(null);
  const load = () => {
    setError(false);
    getJson<{ beds: number; classes: Klass[] }>("/site/schedule").then((d) => { setBeds(d.beds); setClasses(d.classes); }).catch(() => setError(true));
  };
  useEffect(load, []);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: STUDIO_TZ });
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10));
  const names = [...new Set((classes ?? []).map((k) => k.name))];
  const activeDay = selected ?? today;
  return (
    <section className="site-section site-schedule">
      <p className="site-kicker">Tu tiempo, tu práctica</p>
      <div className="site-schedule-title"><h1 id="site-main" tabIndex={-1}>Horario de clases</h1><span><Clock3 aria-hidden="true" />50 min <Users aria-hidden="true" />{beds} lugares</span></div>
      <div className="site-filters" role="group" aria-label="Tipo de clase">
        {["Todas", ...names].map((name) => <button type="button" key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
      </div>
      {error ? <div role="alert"><p>No pudimos cargar el horario.</p><button type="button" className="site-btn" onClick={load}>Reintentar</button></div> : !classes ? <p className="site-muted">Cargando horario…</p> : (
        <>
          <div className="site-date-strip" role="group" aria-label="Día de clase">
            {days.map((d) => <button type="button" key={d} aria-pressed={d === activeDay} onClick={() => setSelected(d)}><span>{weekday(d)}</span><strong>{Number(d.slice(8))}</strong></button>)}
          </div>
          <div className="site-week">
            {days.map((d) => {
              const list = classes.filter((k) => k.date === d && (filter === "Todas" || k.name === filter));
              return <section key={d} className={`site-week-day${d === activeDay ? " is-selected" : ""}${d === today ? " is-today" : ""}`}>
                <h2><span>{weekday(d)}</span><strong>{Number(d.slice(8))}</strong></h2>
                {list.length ? list.map((k, i) => <article key={`${k.time}-${i}`} className={`site-session${k.free === 0 ? " is-full" : ""}`}>
                  <time dateTime={`${d}T${k.time}`}>{hhmm(k.time)}</time><h3>{k.name}</h3><p>con {k.teacher}</p>
                  <span className="site-session-spots">{k.free > 0 ? `${k.free} ${k.free === 1 ? "lugar disponible" : "lugares disponibles"}` : "Completa"}</span>
                  <BookButton site={site} className="site-session-book" label={k.free > 0 ? "Reservar" : "Ver clase"} ariaLabel={`${k.free > 0 ? "Reservar" : "Ver clase"} ${k.name} a las ${hhmm(k.time)}`} />
                </article>) : <p className="site-week-empty">Sin clases{filter !== "Todas" ? ` de ${filter}` : ""}</p>}
              </section>;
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
      <section className="site-section">
        <p className="site-kicker">Comprar</p>
        <h1 id="site-main" tabIndex={-1} className="site-buy-title">Paquetes y membresías</h1>
        <p className="site-muted">Cargando…</p>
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
              {list.map((p) => (
                <article key={p.id} className="site-pack">
                  <h3>{p.name}</h3>
                  <p className="site-muted">{p.credits ? `${p.credits} ${p.credits === 1 ? "clase" : "clases"}` : "Una clase al día"}{p.days ? ` · vigencia ${p.days} días` : ""}</p>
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
              ))}
            </div>
          </section>
        );
      })}
      <p className="site-muted small">Los paquetes son individuales: las clases no se comparten ni se transfieren.</p>
    </section>
  );
}
