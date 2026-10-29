import { useCallback, useEffect, useMemo, useState } from "react";
import { Gift, Minus, Plus, ScanLine, Search } from "lucide-react";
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
  const [reward, setReward] = useState<string | null>(null); // product id of the free smoothie
  const [rewardFor, setRewardFor] = useState<string | null>(null); // publicId whose reward picker is open
  const [pay, setPay] = useState<Pay | null>(null);
  const [received, setReceived] = useState("");
  // One id per ticket: a retry after a dropped connection can never record it twice.
  const [saleId, setSaleId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sale: Sale; member: Member | null; stamps: number } | null>(null);
  const [picker, setPicker] = useState<"scan" | "search" | "create" | null>(null);
  const [recovery, setRecovery] = useState<{ svg: string; expiresAt: string } | null>(null);
  const [find, setFind] = useState("");

  const loadProducts = useCallback(() => {
    api<{ products: Product[] }>("/staff/products")
      .then((r) => setProducts(r.products))
      .catch((e) => setLoadError(errorText(e)));
  }, []);
  useEffect(loadProducts, [loadProducts]);
  // A customer with a free smoothie: the picker opens on its own, so it is never missed.
  useEffect(() => {
    if (member && member.card.rewardsAvailable > 0 && !reward) setRewardFor(member.publicId);
  }, [member]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const lines = [...cart].map(([id, qty]) => ({ product: byId.get(id)!, qty })).filter((l) => l.product);
  const total = lines.reduce((n, l) => n + l.product.priceCents * l.qty, 0);
  const stampsToEarn = member ? lines.reduce((n, l) => n + (l.product.earnsStamp ? l.qty : 0), 0) : 0;
  const smoothies = (products ?? []).filter((p) => p.category === "smoothie");
  // Smoothies first, then each shop group, so a growing catalog stays easy to scan.
  const menuGroups = useMemo(() => {
    const term = find.trim().toLowerCase();
    const m = new Map<string, Product[]>();
    for (const p of products ?? []) {
      if (term && !p.name.toLowerCase().includes(term) && !p.group.toLowerCase().includes(term)) continue;
      m.set(p.group, [...(m.get(p.group) ?? []), p]);
    }
    return [...m].sort(([a, x], [b, y]) => (x[0].category === "smoothie" ? -1 : y[0].category === "smoothie" ? 1 : a.localeCompare(b, "es")));
  }, [products, find]);
  const needsPayment = total > 0;
  const canCharge = (lines.length > 0 || reward) && (!needsPayment || pay) && !busy;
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
        toast(`Tarjeta de ${member.name ?? "la clienta"} agregada`);
      } catch (e) {
        toast(errorText(e), "error");
      }
    },
    [toast],
  );

  const reset = () => {
    setCart(new Map());
    setMember(null);
    setReward(null);
    setPay(null);
    setReceived("");
    setRecovery(null);
    setDone(null);
    setSaleId(crypto.randomUUID());
  };

  // "/staff?canjear=<publicId>" from Clientas or the home alert: load her card straight away.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("canjear");
    if (!id) return;
    history.replaceState(null, "", "/staff");
    onScan(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Hand over the free smoothie on its own (nothing else in the ticket): one tap.
  const redeemNow = async (productId: string) => {
    if (!member) return;
    setBusy(true);
    try {
      const res = await api<{ sale: Sale; member: Member | null; stampsAdded: number }>("/staff/sales", {
        method: "POST",
        body: { saleId, customerPublicId: member.publicId, items: [], rewardProductId: productId },
      });
      setRewardFor(null);
      setDone({ sale: res.sale, member: res.member, stamps: res.stampsAdded });
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const charge = async () => {
    setBusy(true);
    try {
      const res = await api<{ sale: Sale; member: Member | null; stampsAdded: number }>("/staff/sales", {
        method: "POST",
        body: {
          saleId,
          customerPublicId: member?.publicId ?? null,
          items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
          rewardProductId: reward,
          paymentMethod: needsPayment ? pay : undefined,
        },
      });
      setDone({ sale: res.sale, member: res.member, stamps: res.stampsAdded });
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
          {done.sale.items.some((i) => i.isReward) && done.sale.totalCents === 0 ? (
            <>
              <p className="tag">Premio entregado</p>
              <p className="done-total"><Gift className="inline-icon" aria-hidden /> Smoothie gratis</p>
            </>
          ) : (
            <>
              <p className="tag">Venta registrada</p>
              <p className="done-total">{mxn(done.sale.totalCents)}</p>
            </>
          )}
          <p className="muted">{PAYMENT_LABEL[done.sale.paymentMethod]} · {done.sale.items.map((i) => `${i.qty}× ${i.name}${i.isReward ? " (gratis)" : ""}`).join(", ")}</p>
          {m ? (
            <p className="done-stamps">
              {done.stamps > 0 ? `+${done.stamps} ${done.stamps === 1 ? "sello" : "sellos"} para ${m.name?.split(" ")[0]} · ` : ""}
              lleva {m.card.progress === 0 && m.card.rewardsAvailable > 0 ? m.card.stampsPerReward : m.card.progress} de {m.card.stampsPerReward}
              {m.card.rewardsAvailable > 0 ? ` · tiene ${m.card.rewardsAvailable} smoothie${m.card.rewardsAvailable > 1 ? "s" : ""} gratis` : ""}
            </p>
          ) : (
            <p className="muted">Venta sin tarjeta: no se sumaron sellos.</p>
          )}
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
              Agrégalos en <a href="/staff/productos">Productos</a>: smoothies con su precio, y pinzas, calcetas o ropa con sus piezas.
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
                  <span className="muted">Tel. ···{member.phoneLast4} · {member.card.progress === 0 && member.card.rewardsAvailable > 0 ? member.card.stampsPerReward : member.card.progress}/{member.card.stampsPerReward} sellos</span>
                </div>
                <button className="link" onClick={() => { setMember(null); setReward(null); setRecovery(null); }}>Quitar</button>
              </div>
            ) : (
              <>
                <div className="two">
                  <button onClick={() => setPicker("scan")}><ScanLine className="btn-icon" aria-hidden />Escanear</button>
                  <button onClick={() => setPicker("search")}><Search className="btn-icon" aria-hidden />Buscar</button>
                </div>
                <button className="secondary full" onClick={() => setPicker("create")}><Plus className="btn-icon" aria-hidden />Crear tarjeta nueva</button>
                <p className="muted hint">Sin clienta, la venta se registra igual, sin sellos. Si no tiene tarjeta, créala aquí y esta compra ya le suma.</p>
              </>
            )}
            {member && member.card.rewardsAvailable > 0 ? (
              <div className="reward-box">
                <p><Gift className="inline-icon" aria-hidden /> <strong>Tiene {member.card.rewardsAvailable} smoothie{member.card.rewardsAvailable > 1 ? "s" : ""} gratis.</strong> {reward ? "Se aplica en esta venta:" : "¿Lo usa ahora? Elige cuál:"}</p>
                <div className="chips">
                  {smoothies.map((s) => (
                    <button key={s.id} className={reward === s.id ? "chip on" : "chip"} onClick={() => setReward(reward === s.id ? null : s.id)}>{s.name}</button>
                  ))}
                </div>
              </div>
            ) : null}
            {member ? (
              recovery ? (
                <div className="recovery">
                  <p className="tag">Recuperar tarjeta en otro celular</p>
                  <div className="qr" dangerouslySetInnerHTML={{ __html: recovery.svg }} />
                  <p className="muted">Que lo escanee con la cámara de su celular nuevo. Sirve una vez y vence a las {new Date(recovery.expiresAt).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}; su sesión anterior se cierra.</p>
                  <button className="link" onClick={() => setRecovery(null)}>Ocultar</button>
                </div>
              ) : (
                <>
                  <button className="secondary small" onClick={checkIn}>Llegó a su clase (check-in)</button>
                  <button className="link small" onClick={showRecovery}>¿Cambió de celular? Recuperar su tarjeta</button>
                </>
              )
            ) : null}
          </div>

          <div className="ticket-block grow">
            <p className="tag">Ticket</p>
            {lines.length === 0 && !reward ? <p className="muted">Toca un producto para agregarlo.</p> : null}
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
              {reward ? (
                <li className="line-reward">
                  <span className="line-name">{byId.get(reward)?.name} · premio</span>
                  <span />
                  <span className="line-total">Gratis</span>
                </li>
              ) : null}
            </ul>
          </div>

          <div className="ticket-block">
            <div className="total-row">
              <span>Total</span>
              <strong>{mxn(total)}</strong>
            </div>
            {!member && lines.some((l) => l.product.package) ? <p className="warn">Un paquete de clases necesita a la clienta: búscala arriba para que quede en su ficha.</p> : null}
            {member && lines.some((l) => l.product.package) ? <p className="muted hint">El paquete queda en la ficha de {member.name?.split(" ")[0] ?? "la clienta"} con sus clases y su vencimiento.</p> : null}
            {member ? <p className="muted hint">{stampsToEarn > 0 ? `Suma ${stampsToEarn} ${stampsToEarn === 1 ? "sello" : "sellos"}` : "Esta venta no suma sellos"}{reward ? " · usa 8 sellos del premio" : ""}</p> : null}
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
              {busy ? "Registrando…" : needsPayment ? `Cobrar ${mxn(total)}` : reward ? "Entregar smoothie gratis" : "Cobrar"}
            </button>
            {lines.length || reward || member ? <button className="link" onClick={reset}>Vaciar ticket</button> : null}
          </div>
        </aside>
      </div>

      {picker === "scan" ? (
        <Modal title="Escanear tarjeta" onClose={() => setPicker(null)}>
          <Scanner onCard={onScan} />
          <button className="link" onClick={() => setPicker("search")}>No trae el celular: buscar por nombre</button>
        </Modal>
      ) : null}
      {rewardFor && member && member.publicId === rewardFor ? (
        <Modal title={`${member.name?.split(" ")[0] ?? "Tu clienta"} tiene ${member.card.rewardsAvailable > 1 ? `${member.card.rewardsAvailable} smoothies gratis` : "un smoothie gratis"}`} onClose={() => setRewardFor(null)}>
          <p className="muted">Completó sus {member.card.stampsPerReward} sellos. ¿Cuál quiere?</p>
          <div className="reward-grid">
            {smoothies.map((p) => (
              <button key={p.id} className={reward === p.id ? "reward-tile on" : "reward-tile"} onClick={() => setReward(p.id)}>{p.name}</button>
            ))}
          </div>
          <div className="reward-actions">
          {reward ? (
            lines.length === 0 ? (
              <>
                <button className="primary big" disabled={busy} onClick={() => redeemNow(reward)}>{busy ? "Entregando…" : `Entregar ${byId.get(reward)?.name} gratis`}</button>
                <button className="secondary full" onClick={() => setRewardFor(null)}>También va a comprar algo más</button>
              </>
            ) : (
              <button className="primary big" onClick={() => setRewardFor(null)}>Agregar {byId.get(reward)?.name} gratis al ticket</button>
            )
          ) : null}
          <button className="link" onClick={() => { setReward(null); setRewardFor(null); }}>Ahora no, lo guarda para otra visita</button>
          </div>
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
          <MemberSearch autoFocus onPick={(m) => { setPicker(null); setMember(m); toast(`Tarjeta de ${m.name ?? "la clienta"} agregada`); }} />
        </Modal>
      ) : null}
    </main>
  );
}
