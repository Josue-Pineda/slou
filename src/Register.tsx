import { useEffect, useRef, useState } from "react";
import { api, errorText, type Config } from "./api";
import { Logo } from "./LoyaltyCard";

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const REFERRALS = [
  ["instagram", "Instagram"],
  ["recomendacion", "Me lo recomendaron"],
  ["clase", "Tomo clase en Slou"],
  ["pasaba", "Pasaba por aquí"],
  ["otro", "Otro"],
];

declare global {
  interface Window {
    turnstile?: { render(el: HTMLElement, opts: { sitekey: string; callback: (t: string) => void; "expired-callback"?: () => void; language?: string }): string; reset(id?: string): void };
  }
}

export default function Register({ config, onRegistered, onSignIn }: { config: Config; onRegistered: () => void; onSignIn?: () => void }) {
  const [form, setForm] = useState({
    firstName: "", lastName: "", phone: "", email: "", privacyAccepted: false, marketingOptIn: false,
    month: "", day: "", favoriteProductId: "", referralSource: "",
  });
  const [smoothies, setSmoothies] = useState<{ id: string; name: string }[]>([]);
  const [token, setToken] = useState("");
  const tsRef = useRef<HTMLDivElement>(null);
  const tsId = useRef<string | null>(null);

  useEffect(() => {
    api<{ smoothies: { id: string; name: string }[] }>("/menu").then((r) => setSmoothies(r.smoothies)).catch(() => {});
  }, []);

  // Anti-bot check, only when the studio has configured it.
  useEffect(() => {
    if (!config.turnstileSiteKey) return;
    const mount = () => {
      if (!window.turnstile || !tsRef.current || tsId.current) return;
      tsId.current = window.turnstile.render(tsRef.current, { sitekey: config.turnstileSiteKey!, callback: setToken, "expired-callback": () => setToken(""), language: "es" });
    };
    if (window.turnstile) return mount();
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = mount;
    document.head.appendChild(s);
  }, [config.turnstileSiteKey]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const maxDay = form.month ? DAYS_IN[Number(form.month) - 1] : 31;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const birthday = form.month && form.day ? `${form.month.padStart(2, "0")}-${form.day.padStart(2, "0")}` : null;
      await api("/register", {
        method: "POST",
        body: {
          firstName: form.firstName, lastName: form.lastName, phone: form.phone, email: form.email,
          privacyAccepted: form.privacyAccepted, marketingOptIn: form.marketingOptIn,
          birthday, favoriteProductId: form.favoriteProductId || null, referralSource: form.referralSource || null,
          turnstileToken: token || undefined,
        },
      });
      onRegistered();
    } catch (err) {
      setError(errorText(err));
      if (tsId.current) { window.turnstile?.reset(tsId.current); setToken(""); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <div className="pass">
        <header className="pass-head">
          <Logo name={config.studioName} />
        </header>
        <form className="pass-body register" onSubmit={submit}>
          <p className="lead">
            Cada {config.stampsPerReward} smoothies, <strong>uno gratis</strong>.
          </p>
          <div className="row">
            <label>
              <span className="tag">Nombre</span>
              <input autoComplete="given-name" required value={form.firstName} onChange={set("firstName")} />
            </label>
            <label>
              <span className="tag">Apellido</span>
              <input autoComplete="family-name" required value={form.lastName} onChange={set("lastName")} />
            </label>
          </div>
          <label>
            <span className="tag">Teléfono</span>
            <input type="tel" inputMode="tel" autoComplete="tel-national" placeholder="10 dígitos" required value={form.phone} onChange={set("phone")} />
          </label>
          <label>
            <span className="tag">Correo</span>
            <input type="email" autoComplete="email" required value={form.email} onChange={set("email")} />
          </label>
          <fieldset className="optional">
            <legend className="tag">Opcional</legend>
            <div className="bday">
              <span className="field-label">Tu cumpleaños <span className="muted">(te regalamos algo ese mes)</span></span>
              <div className="row">
                <select aria-label="Día de cumpleaños" value={form.day} onChange={set("day")}>
                  <option value="">Día</option>
                  {Array.from({ length: maxDay }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}</option>)}
                </select>
                <select aria-label="Mes de cumpleaños" value={form.month} onChange={set("month")}>
                  <option value="">Mes</option>
                  {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
                </select>
              </div>
            </div>
            {smoothies.length ? (
              <label>
                <span className="field-label">Tu smoothie favorito</span>
                <select value={form.favoriteProductId} onChange={set("favoriteProductId")}>
                  <option value="">Todavía no sé</option>
                  {smoothies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            ) : null}
            <label>
              <span className="field-label">¿Cómo nos conociste?</span>
              <select value={form.referralSource} onChange={set("referralSource")}>
                <option value="">Prefiero no decir</option>
                {REFERRALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </fieldset>
          <label className="check">
            <input type="checkbox" checked={form.privacyAccepted} onChange={set("privacyAccepted")} required />
            <span>
              Acepto el <a href="/privacidad" target="_blank" rel="noreferrer">aviso de privacidad</a>.
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={form.marketingOptIn} onChange={set("marketingOptIn")} />
            <span>Quiero recibir promociones de {config.studioName} (opcional).</span>
          </label>
          {config.turnstileSiteKey ? <div ref={tsRef} className="turnstile" /> : null}
          {error ? <p className="error">{error}</p> : null}
          <button type="submit" className="primary" disabled={busy || (!!config.turnstileSiteKey && !token)}>
            {busy ? "Creando…" : "Crear mi tarjeta"}
          </button>
          {onSignIn ? <button type="button" className="link" onClick={onSignIn}>Ya tengo cuenta: entrar</button> : null}
          <p className="muted small-note">¿Ya tenías tarjeta y cambiaste de celular? Pide en recepción que te la recuperen.</p>
        </form>
      </div>
      <nav className="links">
        <a href="/privacidad">Aviso de privacidad</a>
      </nav>
    </main>
  );
}
