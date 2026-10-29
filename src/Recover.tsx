import { useEffect, useState } from "react";
import { api, errorText } from "./api";
import { Logo } from "./Logo";

// Landing page for the one-time QR reception shows on the iPad.
export default function Recover() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = location.hash.slice(1);
    history.replaceState(history.state, "", "/recuperar"); // do not leave the code in the address bar
    if (!token) return setError(errorText({ code: "invalid_token" }));
    api("/recover", { method: "POST", body: { token } })
      .then(() => location.replace("/"))
      .catch((e) => setError(errorText(e)));
  }, []);

  return (
    <main className="page">
      <div className="pass">
        <header className="pass-head">
          <Logo name="Slou" />
        </header>
        <div className="pass-body login">
          {error ? <p className="error">{error}</p> : <p className="muted">Recuperando tu tarjeta…</p>}
          {error ? <a href="/sitio">Ir al sitio</a> : null}
        </div>
      </div>
    </main>
  );
}
