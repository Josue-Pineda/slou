import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDown, Minus, Plus, Search } from "lucide-react";
import { api, ApiError, errorText, mxn, PAYMENT_LABEL, type Member, type Product, type Sale, type User } from "./api";
import { Empty, Loading, MemberSearch, Modal, SearchField, staffNav, useToast, WorkBar } from "./ui";
import { CustomerForm } from "./CustomerAdmin";
import { StaffAlerts } from "./Home";

type Pay = "card" | "cash";
type StockEntry = { id: string; qty: string; error: string | null };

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
  const [picker, setPicker] = useState<"search" | "create" | null>(null);
  const [find, setFind] = useState("");
  const [stockEntry, setStockEntry] = useState<StockEntry | null>(null);
  const [savingStock, setSavingStock] = useState(false);
  const savingStockNow = useRef(false);
  const stockTrigger = useRef<HTMLButtonElement | null>(null);
  const stockAttempts = useRef(new Map<string, { movementId: string; qty: number }>());
  const ticketRef = useRef<HTMLElement | null>(null);
  const [ticketInView, setTicketInView] = useState(false);

  const loadProducts = useCallback(() => {
    api<{ products: Product[] }>("/staff/products")
      .then((r) => setProducts(r.products))
      .catch((e) => setLoadError(errorText(e)));
  }, []);
  useEffect(loadProducts, [loadProducts]);
  useEffect(() => {
    const el = ticketRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setTicketInView(entry.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [done]);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const stockProduct = stockEntry ? byId.get(stockEntry.id) : undefined;
  const retryStock = stockEntry && stockAttempts.current.has(stockEntry.id);
  const lines = [...cart].map(([id, qty]) => ({ product: byId.get(id)!, qty })).filter((l) => l.product);
  const itemCount = lines.reduce((n, l) => n + l.qty, 0);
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
  const canCharge = lines.length > 0 && (!needsPayment || pay) && !busy && !stockEntry;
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

  const openStockEntry = (id: string, trigger: HTMLButtonElement) => {
    const pending = stockAttempts.current.get(id);
    stockTrigger.current = trigger;
    setStockEntry({
      id,
      qty: pending ? String(pending.qty) : "",
      error: pending ? "Falta confirmar la entrada. Vuelve a intentarlo." : null,
    });
  };

  const closeStockEntry = () => {
    const trigger = stockTrigger.current;
    const productButton = trigger?.previousElementSibling as HTMLButtonElement | null | undefined;
    setStockEntry(null);
    requestAnimationFrame(() => (trigger?.isConnected ? trigger : productButton)?.focus({ preventScroll: true }));
  };

  const saveStockEntry = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!stockEntry || savingStockNow.current) return;
    const id = stockEntry.id;
    const pending = stockAttempts.current.get(id);
    // A dropped response can hide a saved movement. Retry that exact entry.
    const attempt = pending ?? { movementId: crypto.randomUUID(), qty: Number(stockEntry.qty) };
    stockAttempts.current.set(id, attempt);
    savingStockNow.current = true;
    setSavingStock(true);
    setStockEntry({ ...stockEntry, error: null });
    try {
      const { product } = await api<{ product: Product }>(`/staff/catalog/${id}/stock`, {
        method: "POST",
        body: { ...attempt, kind: "restock" },
      });
      stockAttempts.current.delete(id);
      setProducts((items) => items?.map((item) => item.id === product.id ? product : item) ?? null);
      closeStockEntry();
      toast(`Entrada registrada: ${product.name} ahora tiene ${product.stock}`);
    } catch (error) {
      const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500;
      if (!pending && rejected) stockAttempts.current.delete(id);
      setStockEntry({ ...stockEntry, error: rejected ? errorText(error) : "Falta confirmar la entrada. Vuelve a intentarlo." });
    } finally {
      savingStockNow.current = false;
      setSavingStock(false);
    }
  };

  const selectCustomer = useCallback(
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
    setDone(null);
    setSaleId(crypto.randomUUID());
  };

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
      <div className="pos" inert={Boolean(stockEntry)}>
        <section className="menu-col" aria-label="Productos">
          {loadError ? <p className="error">{loadError}</p> : null}
          {!products && !loadError ? <Loading text="Cargando menú…" /> : null}
          {products && products.length === 0 ? (
            <Empty title="Todavía no hay productos">
              Agrégalos en <a href="/staff/productos">Productos</a>: pinzas, calcetas o ropa con sus piezas, y los paquetes de clases.
            </Empty>
          ) : null}
          {products && products.length > 8 ? (
            <SearchField className="menu-search" placeholder="Buscar producto o paquete…" label="Buscar producto" value={find} onChange={setFind} />
          ) : null}
          {products && products.length > 0 && menuGroups.length === 0 ? <Empty title={`Nada coincide con “${find}”`}>Revisa cómo se escribe, o agrégalo en <a href="/staff/productos">Productos</a>.</Empty> : null}
          {menuGroups.map(([group, items]) => {
            return (
              <div key={group} className="menu-group">
                <h2 className="tag">{group}</h2>
                <div className="tiles">
                  {items.map((p) => {
                    const q = cart.get(p.id) ?? 0;
                    const out = p.stockStatus === "out";
                    return (
                      <div key={p.id} className={`tile${q ? " in" : ""}${out ? " out" : ""}`}>
                        <button type="button" className="tile-product" onClick={() => add(p.id)}>
                          <span className="tile-name">{p.name}</span>
                          <span className="tile-price-row">
                            <span className="tile-price">{mxn(p.priceCents)}</span>
                            {q ? <span className="tile-qty">{q}</span> : null}
                          </span>
                          {p.trackStock ? <span className="tile-stock">{out ? "Agotado" : `Quedan ${p.stock}`}</span> : null}
                        </button>
                        {out || p.stockStatus === "low" || stockAttempts.current.has(p.id) ? (
                          <button type="button" className="tile-restock secondary" aria-label={`Registrar entrada de ${p.name}`}
                            aria-haspopup="dialog" disabled={busy} onClick={(e) => openStockEntry(p.id, e.currentTarget)}>Registrar entrada</button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>

        <aside ref={ticketRef} className="ticket" aria-label="Ticket">
          <div className="ticket-block">
            <p className="tag">Clienta</p>
            {member ? (
              <div className="who-row">
                <span className="avatar sm">{(member.name ?? member.email)[0]?.toUpperCase()}</span>
                <div className="who-main">
                  <strong>{member.name}</strong>
                  <span className="muted">Tel. ···{member.phoneLast4}</span>
                </div>
                <button className="link" onClick={() => { setMember(null); }}>Quitar</button>
              </div>
            ) : (
              <>
                <button className="secondary full" onClick={() => setPicker("search")}><Search className="btn-icon" aria-hidden />Buscar clienta</button>
                <button className="secondary full" onClick={() => setPicker("create")}><Plus className="btn-icon" aria-hidden />Clienta nueva</button>
                <p className="muted hint">Sin clienta, la venta se registra igual. Un paquete de clases sí necesita a la clienta.</p>
              </>
            )}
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
                <span className="tag pay-label" id="pay-label">Forma de pago</span>
                <div className="two seg" role="radiogroup" aria-labelledby="pay-label">
                  <button role="radio" aria-checked={pay === "card"} className={pay === "card" ? "on" : ""} onClick={() => setPay("card")}>Tarjeta</button>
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

      {itemCount > 0 && !ticketInView ? (
        <div className="cart-dock" role="region" aria-label="Resumen del ticket">
          <div className="cart-dock-info">
            <strong>{mxn(total)}</strong>
            <span>{itemCount} {itemCount === 1 ? "artículo" : "artículos"}{member ? ` · ${member.name ?? "Clienta"}` : ""}</span>
          </div>
          <button type="button" className="cart-dock-go" onClick={() => ticketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            Ir a cobrar<ArrowDown className="btn-icon" aria-hidden />
          </button>
        </div>
      ) : null}

      {stockEntry && stockProduct ? (
        <Modal title="Registrar entrada" onClose={() => { if (!savingStockNow.current) closeStockEntry(); }}>
          <form className="product-form" onSubmit={saveStockEntry}>
            <strong className="stock-entry-name">{stockProduct.name}</strong>
            <label>
              <span className="tag">Piezas que llegaron</span>
              <input autoFocus type="number" inputMode="numeric" required min={1} max={10000} step={1}
                value={stockEntry.qty} readOnly={Boolean(retryStock)}
                onChange={(e) => setStockEntry({ ...stockEntry, qty: e.target.value, error: null })} />
            </label>
            {stockEntry.error ? <p className="error" role="alert">{stockEntry.error}</p> : null}
            <button type="submit" className="primary" disabled={savingStock}>
              {savingStock ? "Guardando…" : retryStock ? "Reintentar" : "Guardar entrada"}
            </button>
          </form>
        </Modal>
      ) : null}
      {picker === "create" ? (
        <CustomerForm
          onClose={() => setPicker(null)}
          onSaved={async (created) => {
            setPicker(null);
            if (created) await selectCustomer(created.publicId);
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
