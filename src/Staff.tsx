import { useCallback, useEffect, useMemo, useState } from "react";
import { Minus, Plus, ScanLine, Search } from "lucide-react";
import QRCode from "qrcode";
import { api, ApiError, errorText, mxn, PAYMENT_LABEL, type Member, type Product, type Sale, type User } from "./api";
import Scanner from "./Scanner";
import { Empty, Loading, MemberSearch, Modal, staffNav, useToast, WorkBar } from "./ui";
import { CustomerForm } from "./CustomerAdmin";
import { StaffAlerts } from "./Home";
import { clock } from "./time";

type Pay = "card" | "cash";

export default function Staff({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cart, setCart] = useState<Map<string, number>>(new Map());
  const [member, setMember] = useState<Member | null>(null);
  const [pay, setPay] = useState<Pay | null>(null);
  const [received, setReceived] = useState("");
  // One id per ticket: a retry after a dropped connection can never record it twice.
  const [saleId, setSaleId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sale: Sale; member: Member | null } | null>(null);
  const [picker, setPicker] = useState<"scan" | "search" | "create" | null>(null);
  const [recovery, setRecovery] = useState<{ svg: string; expiresAt: string } | null>(null);
  const [find, setFind] = useState("");

  const loadProducts = useCallback(() => {
    api<{ products: Product[] }>("/staff/products")
      .then((r) => setProducts(r.products))
      .catch((e) => setLoadError(errorText(e)));
  }, []);
  useEffect(loadProducts, [loadProducts]);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const lines = [...cart].map(([id, qty]) => ({ product: byId.get(id)!, qty })).filter((l) => l.product);
  const total = lines.reduce((n, l) => n + l.product.priceCents * l.qty, 0);
  // One block per group, in alphabetical order, so a growing catalog stays easy to scan.
  const menuGroups = useMemo(() => {
    const term = find.trim().toLowerCase();
    const m = new Map<string, Product[]>();
    for (const p of products ?? []) {
      if (term && !p.name.toLowerCase().includes(term) && !p.group.toLowerCase().includes(term)) continue;
      m.set(p.group, [...(m.get(p.group) ?? []), p]);
    }
    return [...m].sort(([a], [b]) => a.localeCompare(b, "es"));
  }, [products, find]);
  const needsPayment = total > 0;
  const canCharge = lines.length > 0 && (!needsPayment || pay) && !busy;
  const receivedCents = Math.round(Number(received.replace(",", ".")) * 100);
  const change = pay === "cash" && received && receivedCents >= total ? receivedCents - total : null;

  const add = (id: string, d = 1) =>
    setCart((c) => {
      const next = new Map(c);
      const q = (next.get(id) ?? 0) + d;
      if (q <= 0) next.delete(id);
      else next.set(id, Math.min(q, 50));
      return next;
    });

  const onScan = useCallback(
    async (publicId: string) => {
      setPicker(null);
      try {
        const { member } = await api<{ member: Member }>(`/staff/member/${encodeURIComponent(publicId)}`);
        setMember(member);
        toast(`${member.name ?? "La clienta"} agregada al ticket`);
      } catch (e) {
        toast(errorText(e), "error");
      }
    },
    [toast],
  );

  const reset = () => {
    setCart(new Map());
    setMember(null);
    setPay(null);
    setReceived("");
    setRecovery(null);
    setDone(null);
    setSaleId(crypto.randomUUID());
  };

  // "/staff?canjear=<publicId>" (an older link from Clientas): load her straight away.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("canjear");
    if (!id) return;
    history.replaceState(history.state, "", "/staff");
    onScan(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const charge = async () => {
    setBusy(true);
    try {
      const res = await api<{ sale: Sale; member: Member | null }>("/staff/sales", {
        method: "POST",
        body: {
          saleId,
          customerPublicId: member?.publicId ?? null,
          items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
          paymentMethod: needsPayment ? pay : undefined,
        },
      });
      setDone({ sale: res.sale, member: res.member });
      loadProducts(); // refresh stock badges
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  // Scanning her card also checks her in to the class she booked for now.
  const checkIn = async () => {
    if (!member) return;
    try {
      const r = await api<{ time: string; bed: number }>("/staff/bookings/checkin-card", { method: "POST", body: { publicId: member.publicId } });
      toast(`Check-in listo: clase de las ${clock(r.time)}, cama ${r.bed}`);
    } catch (e) {
      toast(e instanceof ApiError && e.code === "no_booking_now" ? "No tiene reserva en la próxima hora. Agrégala en Clases y reservas." : errorText(e), "error");
    }
  };
  const showRecovery = async () => {
    if (!member) return;
    try {
      const { url, expiresAt } = await api<{ url: string; expiresAt: string }>("/staff/recovery", { method: "POST", body: { publicId: member.publicId } });
      setRecovery({ svg: await QRCode.toString(url, { type: "svg", margin: 0 }), expiresAt });
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const bar = <WorkBar title={user.role === "admin" ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(user.role === "admin")} onLogout={onLogout} />;

  if (done) {
    const m = done.member;
    return (
      <main className="work">
        {bar}
        <section className="panel done">
          <p className="tag">Venta registrada</p>
          <p className="done-total">{mxn(done.sale.totalCents)}</p>
          <p className="muted">{PAYMENT_LABEL[done.sale.paymentMethod]} · {done.sale.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</p>
          {m ? <p className="muted">A nombre de {m.name ?? "la clienta"}.</p> : null}
          <button className="primary big" onClick={reset} autoFocus>Nueva venta</button>
        </section>
      </main>
    );
  }

  return (
    <main className="work">
      {bar}
      <StaffAlerts />
      <div className="pos">
        <section className="menu-col" aria-label="Productos">
          {loadError ? <p className="error">{loadError}</p> : null}
          {!products && !loadError ? <Loading text="Cargando menú…" /> : null}
          {products && products.length === 0 ? (
            <Empty title="Todavía no hay productos">
              Agrégalos en <a href="/staff/productos">Productos</a>: pinzas, calcetas o ropa con sus piezas, y los paquetes de clases.
            </Empty>
          ) : null}
          {products && products.length > 8 ? (
            <input type="search" className="menu-search" placeholder="Buscar producto" aria-label="Buscar producto" value={find} onChange={(e) => setFind(e.target.value)} />
          ) : null}
          {products && products.length > 0 && menuGroups.length === 0 ? <Empty title={`Nada coincide con “${find}”`}>Revisa cómo se escribe, o agrégalo en <a href="/staff/productos">Productos</a>.</Empty> : null}
          {menuGroups.map(([group, items]) => {
            return (
              <div key={group} className="menu-group">
                <h2 className="tag">{group}</h2>
                <div className="tiles">
                  {items.map((p) => {
                    const q = cart.get(p.id) ?? 0;
                    const out = p.trackStock && (p.stock ?? 0) <= 0;
                    return (
                      <button key={p.id} className={`tile${q ? " in" : ""}${out ? " out" : ""}`} onClick={() => add(p.id)}>
                        {q ? <span className="tile-qty">{q}</span> : null}
                        <span className="tile-name">{p.name}</span>
                        <span className="tile-price">{mxn(p.priceCents)}</span>
                        {p.trackStock ? <span className="tile-stock">{out ? "Sin existencias registradas" : `Quedan ${p.stock}`}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>

        <aside className="ticket" aria-label="Ticket">
          <div className="ticket-block">
            <p className="tag">Clienta</p>
            {member ? (
              <div className="who-row">
                <span className="avatar sm">{(member.name ?? member.email)[0]?.toUpperCase()}</span>
                <div className="who-main">
                  <strong>{member.name}</strong>
                  <span className="muted">Tel. ···{member.phoneLast4}</span>
                </div>
                <button className="link" onClick={() => { setMember(null); setRecovery(null); }}>Quitar</button>
              </div>
            ) : (
              <>
                <div className="two">
                  <button className="secondary" onClick={() => setPicker("scan")}><ScanLine className="btn-icon" aria-hidden />Escanear</button>
                  <button className="secondary" onClick={() => setPicker("search")}><Search className="btn-icon" aria-hidden />Buscar</button>
                </div>
                <button className="secondary full" onClick={() => setPicker("create")}><Plus className="btn-icon" aria-hidden />Clienta nueva</button>
                <p className="muted hint">Sin clienta, la venta se registra igual. Un paquete de clases sí necesita a la clienta.</p>
              </>
            )}
            {member ? (
              recovery ? (
                <div className="recovery">
                  <p className="tag">Recuperar su cuenta en otro celular</p>
                  <div className="qr" dangerouslySetInnerHTML={{ __html: recovery.svg }} />
                  <p className="muted">Que lo escanee con la cámara de su celular nuevo. Sirve una vez y vence a las {new Date(recovery.expiresAt).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}; su sesión anterior se cierra.</p>
                  <button className="link" onClick={() => setRecovery(null)}>Ocultar</button>
                </div>
              ) : (
                <>
                  <button className="secondary small" onClick={checkIn}>Llegó a su clase (check-in)</button>
                  <button className="link small" onClick={showRecovery}>¿Cambió de celular? Recuperar su cuenta</button>
                </>
              )
            ) : null}
          </div>

          <div className="ticket-block grow">
            <p className="tag">Ticket</p>
            {lines.length === 0 ? <p className="muted">Toca un producto para agregarlo.</p> : null}
            <ul className="lines">
              {lines.map((l) => (
                <li key={l.product.id}>
                  <span className="line-name">{l.product.name}</span>
                  <span className="stepper">
                    <button aria-label={`Quitar un ${l.product.name}`} onClick={() => add(l.product.id, -1)}><Minus aria-hidden /></button>
                    <span>{l.qty}</span>
                    <button aria-label={`Agregar un ${l.product.name}`} onClick={() => add(l.product.id, 1)}><Plus aria-hidden /></button>
                  </span>
                  <span className="line-total">{mxn(l.product.priceCents * l.qty)}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="ticket-block">
            <div className="total-row">
              <span>Total</span>
              <strong>{mxn(total)}</strong>
            </div>
            {!member && lines.some((l) => l.product.package) ? <p className="warn">Un paquete de clases necesita a la clienta: búscala arriba para que quede en su ficha.</p> : null}
            {member && lines.some((l) => l.product.package) ? <p className="muted hint">El paquete queda en la ficha de {member.name?.split(" ")[0] ?? "la clienta"} con sus clases y su vencimiento.</p> : null}
            {needsPayment ? (
              <>
                <div className="two seg" role="radiogroup" aria-label="Forma de pago">
                  <button role="radio" aria-checked={pay === "card"} className={pay === "card" ? "on" : ""} onClick={() => setPay("card")}>Tarjeta (terminal)</button>
                  <button role="radio" aria-checked={pay === "cash"} className={pay === "cash" ? "on" : ""} onClick={() => setPay("cash")}>Efectivo</button>
                </div>
                {pay === "cash" ? (
                  <label className="cash">
                    <span className="tag">Recibido</span>
                    <input inputMode="decimal" placeholder="Opcional, para calcular el cambio" value={received} onChange={(e) => setReceived(e.target.value)} />
                    {change !== null ? <span className="change">Cambio: <strong>{mxn(change)}</strong></span> : null}
                  </label>
                ) : null}
              </>
            ) : null}
            <button className="primary big" disabled={!canCharge} onClick={charge}>
              {busy ? "Registrando…" : needsPayment ? `Cobrar ${mxn(total)}` : "Cobrar"}
            </button>
            {lines.length || member ? <button className="link" onClick={reset}>Vaciar ticket</button> : null}
          </div>
        </aside>
      </div>

      {picker === "scan" ? (
        <Modal title="Escanear su código" onClose={() => setPicker(null)}>
          <Scanner onCard={onScan} />
          <button className="link" onClick={() => setPicker("search")}>No trae el celular: buscar por nombre</button>
        </Modal>
      ) : null}
      {picker === "create" ? (
        <CustomerForm
          onClose={() => setPicker(null)}
          onSaved={async (created) => {
            setPicker(null);
            if (created) await onScan(created.publicId);
          }}
        />
      ) : null}
      {picker === "search" ? (
        <Modal title="Buscar clienta" onClose={() => setPicker(null)}>
          <MemberSearch autoFocus onPick={(m) => { setPicker(null); setMember(m); toast(`${m.name ?? "La clienta"} agregada al ticket`); }} />
        </Modal>
      ) : null}
    </main>
  );
}
