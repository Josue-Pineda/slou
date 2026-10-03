import { useEffect, useState } from "react";
import { api, CATEGORY_LABEL, errorText, mxn, type Category, type Product, type User } from "./api";
import { Empty, Loading, staffNav, useToast, WorkBar } from "./ui";

const toCents = (s: string) => Math.round(Number(s.replace(",", ".")) * 100);

export default function Products({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", category: "smoothie" as Category, price: "", stock: "" });
  const [editing, setEditing] = useState<{ id: string; price: string } | null>(null);
  const [stockFor, setStockFor] = useState<{ id: string; kind: "restock" | "adjust"; qty: string; note: string } | null>(null);

  const load = () => api<{ products: Product[] }>("/admin/products").then((r) => setProducts(r.products)).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);

  const replace = (p: Product) => setProducts((ps) => (ps ?? []).map((x) => (x.id === p.id ? p : x)));
  const guard = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { toast(errorText(e), "error"); }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    guard(async () => {
      const priceCents = toCents(form.price);
      if (!Number.isFinite(priceCents) || priceCents < 0) throw Object.assign(new Error(), { code: "invalid_price" });
      const { product } = await api<{ product: Product }>("/admin/products", {
        method: "POST",
        body: { name: form.name, category: form.category, priceCents, initialStock: form.category !== "smoothie" && form.stock ? Number(form.stock) : undefined },
      });
      setProducts((ps) => [...(ps ?? []), product]);
      setForm({ name: "", category: form.category, price: "", stock: "" });
      toast(`${product.name} agregado`);
    });
  };

  const patch = (id: string, body: Record<string, unknown>, msg: string) =>
    guard(async () => {
      const { product } = await api<{ product: Product }>(`/admin/products/${id}`, { method: "PATCH", body });
      replace(product);
      toast(msg);
    });

  const saveStock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockFor) return;
    guard(async () => {
      const qty = Number(stockFor.qty);
      const { product } = await api<{ product: Product }>(`/admin/products/${stockFor.id}/stock`, {
        method: "POST",
        body: { movementId: crypto.randomUUID(), kind: stockFor.kind, qty: stockFor.kind === "restock" ? Math.abs(qty) : qty, note: stockFor.note },
      });
      replace(product);
      setStockFor(null);
      toast(`Inventario de ${product.name}: ${product.stock}`);
    });
  };

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head"><h1>Productos</h1></div>

      <form className="panel product-form" onSubmit={create}>
        <h2>Agregar producto</h2>
        <div className="form-row">
          <label><span className="tag">Nombre</span><input required value={form.name} placeholder={form.category === "smoothie" ? "Ej. Verde detox" : "Ej. Playera Slou · M"} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label><span className="tag">Tipo</span>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Category })}>
              <option value="smoothie">Smoothie (da sello)</option>
              <option value="merch">Ropa o artículo (con inventario)</option>
              <option value="other">Otro</option>
            </select>
          </label>
          <label><span className="tag">Precio (MXN)</span><input required inputMode="decimal" placeholder="85" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
          {form.category !== "smoothie" ? (
            <label><span className="tag">Existencias</span><input inputMode="numeric" placeholder="0" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></label>
          ) : null}
        </div>
        <p className="muted hint">Para tallas o colores, crea un producto por variante: “Playera Slou · M”, “Playera Slou · L”.</p>
        <button type="submit" className="primary">Agregar</button>
      </form>

      {error ? <p className="error">{error}</p> : null}
      {!products && !error ? <Loading /> : null}
      {products && products.length === 0 ? <Empty title="Aún no hay productos">Agrega tus smoothies con su precio y la ropa con sus existencias.</Empty> : null}
      {(["smoothie", "merch", "other"] as Category[]).map((cat) => {
        const items = (products ?? []).filter((p) => p.category === cat);
        if (!items.length) return null;
        return (
          <section key={cat} className="panel">
            <h2>{CATEGORY_LABEL[cat]}</h2>
            <ul className="product-list">
              {items.map((p) => (
                <li key={p.id} className={p.active ? "" : "inactive"}>
                  <span className="product-name"><strong>{p.name}</strong>{!p.active ? <span className="chip">Oculto</span> : null}</span>
                  {editing?.id === p.id ? (
                    <form className="inline" onSubmit={(e) => { e.preventDefault(); patch(p.id, { priceCents: toCents(editing.price) }, "Precio actualizado"); setEditing(null); }}>
                      <input autoFocus inputMode="decimal" aria-label="Precio nuevo" value={editing.price} onChange={(e) => setEditing({ id: p.id, price: e.target.value })} />
                      <button type="submit">Guardar</button>
                    </form>
                  ) : (
                    <button className="link" onClick={() => setEditing({ id: p.id, price: String(p.priceCents / 100) })}>{mxn(p.priceCents)}</button>
                  )}
                  {p.trackStock ? (
                    <span className={`stock${(p.stock ?? 0) <= 3 ? " low" : ""}`}>{p.stock} en existencia</span>
                  ) : <span className="muted">{p.earnsStamp ? "Da 1 sello" : "Sin inventario"}</span>}
                  <span className="product-actions">
                    {p.trackStock ? (
                      <>
                        <button className="link" onClick={() => setStockFor({ id: p.id, kind: "restock", qty: "", note: "" })}>Entrada</button>
                        <button className="link" onClick={() => setStockFor({ id: p.id, kind: "adjust", qty: "", note: "" })}>Ajustar conteo</button>
                      </>
                    ) : null}
                    <button className="link" onClick={() => patch(p.id, { active: !p.active }, p.active ? `${p.name} ya no aparece en ventas` : `${p.name} vuelve a ventas`)}>{p.active ? "Ocultar" : "Mostrar"}</button>
                  </span>
                  {stockFor?.id === p.id ? (
                    <form className="stock-form" onSubmit={saveStock}>
                      <input autoFocus required inputMode="numeric" aria-label="Cantidad" placeholder={stockFor.kind === "restock" ? "Piezas que llegaron" : "± diferencia, ej. -1"} value={stockFor.qty} onChange={(e) => setStockFor({ ...stockFor, qty: e.target.value })} />
                      {stockFor.kind === "adjust" ? <input required placeholder="Motivo (ej. conteo físico)" aria-label="Motivo" value={stockFor.note} onChange={(e) => setStockFor({ ...stockFor, note: e.target.value })} /> : null}
                      <button type="submit" className="primary">{stockFor.kind === "restock" ? "Registrar entrada" : "Ajustar"}</button>
                      <button type="button" className="link" onClick={() => setStockFor(null)}>Cancelar</button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}
