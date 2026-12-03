import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, mxn } from "./api";
import { ClassPassesIcon } from "./PilatesIcons";

// Buying a package online (Stripe Checkout). The server prices it and opens the
// payment page; Stripe sends her back with ?compra=ok or ?compra=cancelada and
// the package lands through the webhook. Off: the Fitune link, as before.

export interface ForSale {
  id: string;
  name: string;
  priceCents: number;
  credits: number | null;
  days: number | null;
  description: string | null;
  firstTime: boolean;
  pricePerClassCents?: number | null;
  savingsPct?: number | null;
  badge?: string | null;
  rulesTags?: string[];
}
export interface ForSaleRes { enabled: boolean; url: string | null; recommendedId?: string | null; packages: ForSale[] }

export const BUY_ERROR: Record<string, string> = {
  first_time_used: "El First Time es solo una vez por persona. Elige otro paquete.",
  product_not_for_sale: "Ese paquete ya no se vende en línea.",
  payment_provider_error: "No pudimos abrir el pago. Intenta de nuevo en un momento.",
  online_sales_off: "La compra en línea no está disponible.",
};

export const packLine = (p: { credits: number | null; days: number | null }) =>
  `${p.credits == null ? "Clases ilimitadas" : `${p.credits} ${p.credits === 1 ? "clase" : "clases"}`}${p.days ? ` · vigencia ${p.days} días` : ""}`;

export function useForSale() {
  const [data, setData] = useState<ForSaleRes | null>(null);
  const load = useCallback(() => {
    api<ForSaleRes>("/me/packages/for-sale")
      .then(setData)
      .catch(() => setData({ enabled: false, url: null, recommendedId: null, packages: [] }));
  }, []);
  useEffect(load, [load]);
  return { data, load };
}

// Without a session, she signs in at /cuenta first and the purchase resumes there.
export async function startCheckout(productId: string, from: "web" | "site"): Promise<string | null> {
  try {
    const r = await api<{ url: string }>("/me/checkout", { method: "POST", body: { productId, from } });
    location.assign(r.url);
    return null;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      location.assign(`/cuenta?comprar=${encodeURIComponent(productId)}`);
      return null;
    }
    return e instanceof ApiError ? BUY_ERROR[e.code] ?? "No pudimos abrir el pago." : "Sin conexión. Intenta de nuevo.";
  }
}

// What came back from Stripe, read once and removed from the address bar.
export function useCheckoutReturn() {
  const [result] = useState(() => new URLSearchParams(location.search).get("compra"));
  useEffect(() => {
    if (!result) return;
    const u = new URL(location.href);
    u.searchParams.delete("compra");
    history.replaceState(history.state, "", u.pathname + u.search + u.hash);
  }, [result]);
  return result === "ok" ? "ok" : result === "cancelada" ? "cancelada" : null;
}

export function BuyPanel({ onBought, data: external }: { onBought: () => void; data?: ForSaleRes | null }) {
  const [own, setOwn] = useState<ForSaleRes | null>(null);
  const data = external !== undefined ? external : own;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const back = useCheckoutReturn();
  const resumed = useRef(false);

  useEffect(() => {
    if (external !== undefined) return;
    api<ForSaleRes>("/me/packages/for-sale").then(setOwn).catch(() => setOwn({ enabled: false, url: null, packages: [] }));
  }, [external]);
  // The webhook can land a moment after she is back: look again shortly.
  useEffect(() => {
    if (back !== "ok") return;
    const t = setTimeout(onBought, 2500);
    return () => clearTimeout(t);
  }, [back, onBought]);

  const buy = async (id: string) => {
    setBusy(id); setMsg(null);
    const err = await startCheckout(id, "web");
    if (err) { setMsg(err); setBusy(null); }
  };
  // Came from "Comprar" on the website before signing in: pick up where she was.
  useEffect(() => {
    const want = new URLSearchParams(location.search).get("comprar");
    if (!data?.enabled || !want || resumed.current) return;
    resumed.current = true;
    const u = new URL(location.href);
    u.searchParams.delete("comprar");
    history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    if (data.packages.some((p) => p.id === want)) void buy(want);
    else setMsg(BUY_ERROR.product_not_for_sale);
  }, [data]);

  if (!data) return null;
  return (
    <section id="buy-packages" className="buy-panel" aria-label="Comprar paquete">
      <h2 className="tag"><ClassPassesIcon className="inline-icon" /> Comprar paquete</h2>
      {back === "ok" ? <p className="notice" role="status">¡Gracias! Tu pago se recibió. Tu paquete aparece en unos segundos.</p> : null}
      {back === "cancelada" ? <p className="notice" role="status">No se hizo ningún cargo. Puedes intentarlo cuando quieras.</p> : null}
      {msg ? <p className="error" role="alert">{msg}</p> : null}
      {!data.enabled ? (
        data.url ? <a className="buy-out" href={data.url} target="_blank" rel="noopener">Ver paquetes y comprar</a> : null
      ) : data.packages.length ? (
        <ul className="buy-list">
          {data.packages.map((p) => {
            const highlighted = !!p.badge && (p.id === data.recommendedId || p.badge === "Más popular" || p.badge === "Primera vez");
            return (
              <li key={p.id} className={`buy-row${highlighted ? " featured" : ""}`}>
                <div>
                  <div className="buy-head">
                    <strong>{p.name}</strong>
                    {p.badge ? <span className="buy-badge">{p.badge}</span> : null}
                  </div>
                  <span className="muted block">{packLine(p)}</span>
                  {p.pricePerClassCents && p.credits && p.credits > 1 ? (
                    <span className="buy-unit block">
                      {mxn(p.pricePerClassCents)} por clase{p.savingsPct ? ` · ahorras ${p.savingsPct} %` : ""}
                    </span>
                  ) : null}
                  {p.rulesTags?.length ? (
                    <div className="rule-pills">
                      {p.rulesTags.map((t) => <span key={t} className="rule-pill">{t}</span>)}
                    </div>
                  ) : p.description ? (
                    <span className="muted block">{p.description}</span>
                  ) : null}
                </div>
                <strong className="buy-price">{mxn(p.priceCents)}</strong>
                <button className="primary" disabled={busy !== null} onClick={() => buy(p.id)}>
                  {busy === p.id ? "Abriendo…" : p.id === data.recommendedId ? "Renovar" : "Comprar"}
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="muted">Por ahora no hay paquetes a la venta en línea. Cómpralo en recepción.</p>}
      {data.enabled ? <p className="muted hint">Pagas con tarjeta, Apple Pay o Google Pay en la página segura de Stripe. Los paquetes son individuales.</p> : null}
    </section>
  );
}
