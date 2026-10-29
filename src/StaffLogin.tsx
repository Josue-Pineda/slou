import { useEffect, useRef, useState } from "react";
import { api, errorText, type Config } from "./api";
import { Logo } from "./Logo";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(opts: { client_id: string; callback: (r: { credential: string }) => void }): void;
          renderButton(el: HTMLElement, opts: Record<string, unknown>): void;
        };
      };
    };
  }
}

export function loadGoogleScript(): Promise<void> {
  if (window.google) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("gsi"));
    document.head.appendChild(s);
  });
}

// Reception and admin sign in with Google; customers never see this screen.
export default function StaffLogin(props: { config: Config; onLogin: () => void; notice?: string; onLogout?: () => void }) {
  const { config, onLogin, notice, onLogout } = props;
  const buttonRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [devEmail, setDevEmail] = useState("");

  useEffect(() => {
    if (!config.googleClientId || notice) return;
    loadGoogleScript()
      .then(() => {
        // On the home-screen app Google's popup can't return to us; use its redirect flow there.
        const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
        window.google!.accounts.id.initialize({
          client_id: config.googleClientId!,
          ...(installed && config.googleRedirect ? { ux_mode: "redirect", login_uri: `${location.origin}/api/auth/google/redirect` } : {}),
          callback: async ({ credential }) => {
            try {
              await api("/auth/google", { method: "POST", body: { credential } });
              onLogin();
            } catch (e) {
              setError(errorText(e));
            }
          },
        });
        window.google!.accounts.id.renderButton(buttonRef.current!, {
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "signin_with",
          locale: "es",
        });
      })
      .catch(() => setError("No se pudo cargar el inicio de sesión de Google."));
  }, [config.googleClientId, onLogin, notice]);

  const devLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/auth/dev", { method: "POST", body: { email: devEmail } });
      onLogin();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <main className="page">
      <div className="pass">
        <header className="pass-head">
          <Logo name={config.studioName} />
        </header>
        <div className="pass-body login">
          <p className="tag">Front Desk</p>
          {notice ? (
            <>
              <p className="muted">{notice}</p>
              {onLogout ? <button className="primary" onClick={onLogout}>Cambiar de cuenta</button> : null}
            </>
          ) : (
            <>
              <p className="muted">Entra con la cuenta de Google que te dio de alta la administración.</p>
              {config.googleClientId ? <div ref={buttonRef} className="google" /> : null}
              {config.devLogin ? (
                <form onSubmit={devLogin} className="dev">
                  <p className="tag">Solo en desarrollo</p>
                  <input type="email" required placeholder="correo@ejemplo.com" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} />
                  <button type="submit" className="primary">Entrar</button>
                </form>
              ) : null}
              {!config.googleClientId && !config.devLogin ? <p className="error">El inicio de sesión de Front Desk no está configurado.</p> : null}
            </>
          )}
          {error ? <p className="error">{error}</p> : null}
        </div>
      </div>
      <nav className="links">
        <a href="/sitio">¿Eres clienta? Reserva en el sitio</a>
      </nav>
    </main>
  );
}
