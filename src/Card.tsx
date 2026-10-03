import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, dateOf, itemsSummary, type Card, type Config, type History, type User } from "./api";
import LoyaltyCard from "./LoyaltyCard";

export const qrPayload = (publicId: string) => `SLOU:${publicId}`;

const POLL_MS = 5000;
const POLL_WINDOW_MS = 10 * 60 * 1000;

export default function CardPage(props: {
  config: Config;
  user: User;
  card: Card;
  history: History | null;
  onRefresh: () => void;
  onLogout: () => void;
}) {
  const { config, user, card, history, onRefresh, onLogout } = props;
  const [showHint, setShowHint] = useState(() => {
    try {
      const ios = /iP(hone|ad|od)/.test(navigator.userAgent);
      const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
      return ios && !standalone && localStorage.getItem("slou_home_hint") !== "no";
    } catch {
      return false;
    }
  });
  const hideHint = () => {
    setShowHint(false);
    try { localStorage.setItem("slou_home_hint", "no"); } catch { /* private mode */ }
  };
  const [qr, setQr] = useState<string>("");

  useEffect(() => {
    QRCode.toString(qrPayload(user.publicId), { type: "svg", margin: 0, errorCorrectionLevel: "M" }).then(setQr);
  }, [user.publicId]);

  // Pick up new stamps while the customer is at the counter, but only while the
  // page is visible and for a limited window: an idle open tab must not burn the
  // Worker's free daily requests.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    let startedAt = 0;
    const stop = () => timer && clearInterval(timer);
    const start = () => {
      stop();
      startedAt = Date.now();
      timer = setInterval(() => {
        if (Date.now() - startedAt > POLL_WINDOW_MS) return stop();
        onRefresh();
      }, POLL_MS);
    };
    const onVisibility = () => (document.visibilityState === "visible" ? (onRefresh(), start()) : stop());
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [onRefresh]);

  const deleteAccount = async () => {
    if (!confirm("¿Borrar tu cuenta? Perderás tus sellos.")) return;
    await api("/me", { method: "DELETE" });
    location.reload();
  };

  const first = user.firstName?.split(" ")[0];

  return (
    <main className="page">
      {first ? <p className="hello">Hola, {first}</p> : null}
      <LoyaltyCard card={card} studioName={config.studioName}>
        <div className="qr-box">
          <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} />
          <span>Muéstralo en recepción</span>
        </div>
      </LoyaltyCard>
      {card.rewardsAvailable > 0 ? <p className="reward-note">{card.rewardsAvailable === 1 ? "¡Tienes un smoothie gratis!" : `¡Tienes ${card.rewardsAvailable} smoothies gratis!`} Pídelo en recepción.</p> : null}
      {showHint ? (
        <div className="hint-card">
          <p><strong>Tenla a un toque:</strong> en Safari toca Compartir y luego <strong>Agregar a pantalla de inicio</strong>.</p>
          <button className="link" onClick={hideHint}>Entendido</button>
        </div>
      ) : null}
      {history ? (
        <section className="visits" aria-label="Tus visitas">
          <div className="visits-head">
            <h2 className="tag">Tus visitas</h2>
            <span className="muted">{history.totalSmoothies} {history.totalSmoothies === 1 ? "smoothie" : "smoothies"} en total</span>
          </div>
          {history.visits.length === 0 ? (
            <p className="muted">Aquí verás tus compras. En tu próxima visita, muestra tu QR al pagar.</p>
          ) : (
            <ul>
              {history.visits.map((v) => (
                <li key={v.id}><span className="muted">{dateOf(v.createdAt)}</span><span>{itemsSummary(v.items)}</span></li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      <nav className="links">
        <button className="link" onClick={onLogout}>Salir</button>
        <button className="link danger" onClick={deleteAccount}>Borrar cuenta</button>
        <a href="/privacidad">Privacidad</a>
      </nav>
    </main>
  );
}
