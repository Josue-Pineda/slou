import { useEffect, useRef, useState } from "react";
import { KeyRound } from "lucide-react";
import { api, errorText, type Config } from "./api";
import { Logo } from "./Logo";
import { loadGoogleScript } from "./StaffLogin";
import { authenticatePasskey, passkeyCapabilities } from "./passkeys";

// "Entrar": one screen for clients and staff. Only the doors the server has
// switched on show (/config.login): a code by email or phone, Google, Apple, or Passkeys.
// Every door proves an email, phone, or passkey and opens the account it belongs to;
// a new person completes her profile once (name, phone, privacy).

declare global {
  interface Window {
    AppleID?: {
      auth: {
        init(opts: { clientId: string; scope: string; redirectURI: string; usePopup: boolean }): void;
        signIn(): Promise<{ authorization: { id_token: string }; user?: { name?: { firstName?: string; lastName?: string } } }>;
      };
    };
  }
}

type Channel = "email" | "phone";
interface Profile { email: string | null; emailVerified: boolean; phone: string | null; phoneVerified: boolean; firstName: string | null; lastName: string | null }
type SignIn = { user?: unknown; needsProfile?: boolean; ticket?: string; profile?: Profile };

const RESEND_COOLDOWN_SEC = 45;

const script = (src: string) =>
  new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.async = true; s.onload = () => resolve(); s.onerror = () => reject(new Error(src));
    document.head.appendChild(s);
  });

export default function Login({ config, onLogin, staff, onRegister, teacher }: { config: Config; onLogin: () => void; staff?: boolean; teacher?: boolean; onRegister?: () => void }) {
  const doors = teacher && config.login ? { ...config.login, phone: null, apple: false, appleWebClientId: null } : config.login;
  const [step, setStep] = useState<"choose" | "code" | "profile">("choose");
  const [channel, setChannel] = useState<Channel>(doors?.email ? "email" : "phone");
  const [to, setTo] = useState("");
  const [code, setCode] = useState("");
  const [passwordMode, setPasswordMode] = useState(false);
  const [resetPassword, setResetPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [ticket, setTicket] = useState<{ ticket: string; profile: Profile } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [devEmail, setDevEmail] = useState("");
  const [pkCaps, setPkCaps] = useState({ supported: false, platform: false, conditional: false });
  const googleRef = useRef<HTMLDivElement>(null);
  const tsRef = useRef<HTMLDivElement>(null);
  const tsId = useRef<string | null>(null);
  const [tsToken, setTsToken] = useState("");
  const pkAbort = useRef<AbortController | null>(null);
  const autoVerified = useRef<string>("");

  const resetTurnstile = () => {
    setTsToken("");
    if (tsId.current && window.turnstile) {
      try { (window.turnstile as { reset?: (id: string) => void }).reset?.(tsId.current); } catch { /* noop */ }
    }
  };

  // A sign-in either opens the account or asks for the profile once.
  const after = (r: SignIn) => {
    if (r.needsProfile && r.ticket && r.profile) { setTicket({ ticket: r.ticket, profile: r.profile }); setStep("profile"); }
    else onLogin();
  };
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await f(); } catch (e) { setError(errorText(e)); resetTurnstile(); } finally { setBusy(false); }
  };

  // Detect WebAuthn Passkey capabilities on mount and arm Conditional UI autofill when supported.
  useEffect(() => {
    let active = true;
    passkeyCapabilities().then((caps) => {
      if (active) setPkCaps(caps);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (step !== "choose" || !pkCaps.conditional) return;
    const ctrl = new AbortController();
    pkAbort.current = ctrl;
    authenticatePasskey(ctrl.signal, true)
      .then((res) => { if (res.ok) onLogin(); else if (!res.cancelled && res.message) setError(res.message); })
      .catch(() => { /* silent for conditional autofill */ });
    return () => { ctrl.abort(); if (pkAbort.current === ctrl) pkAbort.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, pkCaps.conditional]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (!doors?.google || !config.googleClientId || step !== "choose") return;
    loadGoogleScript().then(() => {
      window.google!.accounts.id.initialize({
        client_id: config.googleClientId!,
        callback: ({ credential }) => run(async () => after(await api<SignIn>("/auth/google", { method: "POST", body: { credential } }))),
      });
      if (googleRef.current) window.google!.accounts.id.renderButton(googleRef.current, { theme: "outline", size: "large", shape: "pill", text: "continue_with", locale: "es", width: 300 });
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doors?.google, config.googleClientId, step]);

  // Sending a code asks Turnstile first, when the studio has it on.
  useEffect(() => {
    if (!config.turnstileSiteKey || step !== "choose") return;
    const mount = () => {
      if (!window.turnstile || !tsRef.current) return;
      tsId.current = window.turnstile.render(tsRef.current, { sitekey: config.turnstileSiteKey!, callback: setTsToken, "expired-callback": () => setTsToken(""), language: "es" });
    };
    if (window.turnstile) mount(); else script("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit").then(mount).catch(() => {});
  }, [config.turnstileSiteKey, step]);

  const send = () => run(async () => {
    const r = await api<{ devCode?: string }>("/auth/code/send", { method: "POST", body: { channel, to, turnstileToken: tsToken || undefined } });
    if (r.devCode) setCode(r.devCode); // local only: the server also prints it
    autoVerified.current = "";
    setCooldown(RESEND_COOLDOWN_SEC);
    setStep("code");
    resetTurnstile();
  });

  const verify = (digits = code) => run(async () => after(await api<SignIn>("/auth/code/verify", {
    method: "POST",
    body: { channel, to, code: digits, ...(resetPassword ? { newPassword: password } : {}) },
  })));

  const onCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    // Auto-submit once all 6 digits are entered or pasted (except password reset, which also needs the new password).
    if (digits.length === 6 && !resetPassword && !busy && autoVerified.current !== digits) {
      autoVerified.current = digits;
      void verify(digits);
    }
  };

  const passkeyLogin = () => run(async () => {
    // Abort any pending conditional autofill prompt before triggering explicit prompt.
    pkAbort.current?.abort();
    const ctrl = new AbortController();
    pkAbort.current = ctrl;
    const res = await authenticatePasskey(ctrl.signal, false);
    if (res.ok) onLogin();
    else if (!res.cancelled && res.message) setError(res.message);
  });

  const apple = () => run(async () => {
    if (!window.AppleID) await script("https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/es_MX/appleid.auth.js");
    window.AppleID!.auth.init({ clientId: doors!.appleWebClientId!, scope: "name email", redirectURI: `${location.origin}/entrar`, usePopup: true });
    const r = await window.AppleID!.auth.signIn();
    after(await api<SignIn>("/auth/apple", { method: "POST", body: { identityToken: r.authorization.id_token, firstName: r.user?.name?.firstName, lastName: r.user?.name?.lastName } }));
  });

  const devLogin = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await api("/auth/dev", { method: "POST", body: { email: devEmail } }); onLogin(); }); };

  const codeDoor = doors?.email || doors?.phone;
  const phoneVia = doors?.phone === "whatsapp" ? "por WhatsApp" : "";

  return (
    <main className="page">
      <div className="pass">
        <header className="pass-head"><Logo name={config.studioName} /></header>
        {step === "profile" && ticket ? (
          <CompleteProfile ticket={ticket.ticket} profile={ticket.profile} studio={config.studioName} onDone={onLogin} onExpired={() => { setTicket(null); setStep("choose"); setError(errorText({ code: "ticket_expired" })); }} />
        ) : (
          <div className="pass-body login entrar">
            <p className="tag" id="signin-heading">{teacher ? "Acceso de maestras y maestros" : staff ? "Front Desk" : "Entrar"}</p>
            {step === "choose" ? (
              <>
                {passwordMode ? (
                  <form className="code-form" onSubmit={(e) => { e.preventDefault(); run(async () => after(await api<SignIn>("/auth/password", { method: "POST", body: { email: to, password } }))); }}>
                    <label htmlFor="password-email">Correo<input id="password-email" name="email" spellCheck={false} type="email" autoComplete="username webauthn" aria-describedby="signin-heading" required value={to} onChange={(e) => setTo(e.target.value)} /></label>
                    <label htmlFor="current-password">Contraseña<input id="current-password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
                    <label className="check"><input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />Mostrar contraseña</label>
                    <button className="primary" disabled={busy}>{busy ? "Entrando…" : "Entrar con contraseña"}</button>
                    <button className="link" type="button" disabled={busy} onClick={() => { setPasswordMode(false); setResetPassword(true); setChannel("email"); setPassword(""); setError(null); }}>Crear o recuperar contraseña</button>
                    <button className="link" type="button" disabled={busy} onClick={() => { setPasswordMode(false); setResetPassword(false); setPassword(""); setError(null); }}>Usar código por correo</button>
                  </form>
                ) : codeDoor ? (
                  <form className="code-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
                    {resetPassword ? <p className="muted">Confirma tu correo con un código para crear o recuperar tu contraseña. Se cerrarán las otras sesiones.</p> : null}
                    {!resetPassword && doors?.email && doors?.phone ? (
                      <div className="seg compact" role="radiogroup" aria-label="Recibir el código por">
                        {(["email", "phone"] as const).map((c) => (
                          <button key={c} type="button" role="radio" aria-checked={channel === c} className={channel === c ? "on" : ""} onClick={() => { setChannel(c); setTo(""); }}>{c === "email" ? "Correo" : "Celular"}</button>
                        ))}
                      </div>
                    ) : null}
                    {channel === "email"
                      ? <input type="email" autoComplete="username webauthn" aria-label="Correo electrónico" aria-describedby="signin-heading" required placeholder="tu@correo.com" value={to} onChange={(e) => setTo(e.target.value)} />
                      : <input type="tel" inputMode="tel" autoComplete="tel-national" aria-label="Celular" required placeholder="Celular, 10 dígitos" value={to} onChange={(e) => setTo(e.target.value)} />}
                    {config.turnstileSiteKey ? <div ref={tsRef} className="turnstile" /> : null}
                    <button type="submit" className="primary" disabled={busy || (!!config.turnstileSiteKey && !tsToken)}>
                      {busy ? "Enviando…" : channel === "email" ? "Enviarme un código" : `Enviarme un código ${phoneVia}`.trim()}
                    </button>
                  </form>
                ) : null}
                {pkCaps.supported ? (
                  <button type="button" className="secondary passkey-btn" disabled={busy} onClick={passkeyLogin}>
                    <KeyRound aria-hidden />Entrar con Passkey
                  </button>
                ) : null}
                {doors?.password && !passwordMode ? <button className="link" disabled={busy} onClick={() => { setPasswordMode(true); setResetPassword(false); setError(null); }}>Usar correo y contraseña</button> : null}
                {doors?.google && config.googleClientId ? <div ref={googleRef} className="google" /> : null}
                {doors?.appleWebClientId ? <button className="apple-btn" onClick={apple} disabled={busy}> Continuar con Apple</button> : null}
                {staff && config.devLogin ? (
                  <form onSubmit={devLogin} className="dev">
                    <p className="tag">Solo en desarrollo</p>
                    <input type="email" required placeholder="correo@ejemplo.com" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} />
                    <button type="submit" className="primary">Entrar sin Google</button>
                  </form>
                ) : null}
                {!codeDoor && !doors?.google && !doors?.appleWebClientId && !config.devLogin ? <p className="error">Todavía no hay forma de entrar configurada.</p> : null}
                {onRegister ? <button className="link" onClick={onRegister}>Crear mi cuenta con el formulario</button> : null}
              </>
            ) : (
              <form className="code-form" onSubmit={(e) => { e.preventDefault(); verify(); }}>
                <p className="muted">Te mandamos un código de 6 dígitos a <strong>{to}</strong>. Vence en 10 minutos.</p>
                <input className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus placeholder="000000" value={code} onChange={(e) => onCodeChange(e.target.value)} />
                {resetPassword ? <>
                  <label htmlFor="new-password">Nueva contraseña<input id="new-password" name="newPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" minLength={15} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>

                  <label className="check"><input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />Mostrar contraseña</label>
                  <p className="muted">Usa entre 15 y 128 caracteres. Puedes usar una frase larga.</p>
                </> : null}
                <button type="submit" className="primary" disabled={busy || code.length !== 6 || (resetPassword && ([...password].length < 15 || [...password].length > 128))}>{busy ? "Revisando…" : "Entrar"}</button>
                <div className="links">
                  <button type="button" className="link" onClick={send} disabled={busy || cooldown > 0}>
                    {cooldown > 0 ? `Reenviar en ${cooldown} s` : "Mandar otro código"}
                  </button>
                  <button type="button" className="link" onClick={() => { setStep("choose"); setCode(""); setCooldown(0); resetTurnstile(); }}>Cambiar {channel === "email" ? "correo" : "celular"}</button>
                </div>
              </form>
            )}
            {error ? <p className="error" role="alert">{error}</p> : null}
          </div>
        )}
      </div>
      <nav className="links">
        {staff ? <a href="/sitio">¿Eres clienta? Reserva en el sitio</a> : <a href="/privacidad">Aviso de privacidad</a>}
      </nav>
    </main>
  );
}

// Once, for someone new: what the door did not prove, and the privacy notice.
function CompleteProfile({ ticket, profile, studio, onDone, onExpired }: { ticket: string; profile: Profile; studio: string; onDone: () => void; onExpired: () => void }) {
  const [f, setF] = useState({ firstName: profile.firstName ?? "", lastName: profile.lastName ?? "", phone: profile.phone ?? "", email: profile.email ?? "", privacyAccepted: false, marketingOptIn: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api("/auth/complete", { method: "POST", body: { ticket, ...f } });
      onDone();
    } catch (err) {
      if ((err as { code?: string }).code === "ticket_expired") onExpired(); else setError(errorText(err));
    } finally { setBusy(false); }
  };
  return (
    <form className="pass-body register" onSubmit={submit}>
      <p className="lead">Bienvenida a {studio}. Completa tu perfil una sola vez.</p>
      <div className="row">
        <label><span className="tag">Nombre</span><input autoComplete="given-name" required value={f.firstName} onChange={set("firstName")} /></label>
        <label><span className="tag">Apellido</span><input autoComplete="family-name" required value={f.lastName} onChange={set("lastName")} /></label>
      </div>
      {profile.phoneVerified ? <p className="muted small-note">Celular confirmado: {profile.phone}</p> : (
        <label><span className="tag">Celular</span><input type="tel" inputMode="tel" autoComplete="tel-national" placeholder="10 dígitos" required value={f.phone} onChange={set("phone")} /></label>
      )}
      {profile.emailVerified ? <p className="muted small-note">Correo confirmado: {profile.email}</p> : (
        <label><span className="tag">Correo</span><input type="email" autoComplete="email" required value={f.email} onChange={set("email")} /></label>
      )}
      <label className="check">
        <input type="checkbox" checked={f.privacyAccepted} onChange={set("privacyAccepted")} required />
        <span>Acepto el <a href="/privacidad" target="_blank" rel="noreferrer">aviso de privacidad</a>.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={f.marketingOptIn} onChange={set("marketingOptIn")} />
        <span>Quiero recibir promociones de {studio} (opcional).</span>
      </label>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : "Listo, entrar"}</button>
    </form>
  );
}
