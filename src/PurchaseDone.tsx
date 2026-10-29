// Where Stripe Checkout sends the iOS app's Safari sheet back: no session there
// (Safari does not share the app's), so it only says what happened and to close it.
export default function PurchaseDone() {
  const ok = new URLSearchParams(location.search).get("compra") === "ok";
  return (
    <main className="page">
      <article className="panel prose purchase-done">
        <h1>{ok ? "¡Gracias por tu compra!" : "Compra cancelada"}</h1>
        <p>{ok ? "Tu pago se recibió. Tu paquete aparece en la app en unos segundos." : "No se hizo ningún cargo."}</p>
        <p className="muted">Toca «OK» arriba para regresar a la app.</p>
      </article>
    </main>
  );
}
