import { useEffect, useMemo, useState } from "react";
import { api, errorText, mxn, pesos, type Category, type Product, type User } from "./api";
import { Empty, Loading, staffNav, useToast, WorkBar } from "./ui";

type Kind = "smoothie" | "merch" | "other" | "package";

// Catalog for reception and admin. Every change is recorded with who made it;
// the history lives on each product's page.
export default function Products({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [groups, setGroups] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [adding, setAdding] = useState(false);
  // No type preselected: it decides stamps and stock, so reception picks it on purpose.
  const [form, setForm] = useState({ kind: null as Kind | null, name: "", group: "", price: "", cost: "", stock: "", credits: "", days: "30" });
  const looksLikeSmoothie = form.kind === "merch" && /smoothie|licuado|batido/i.test(`${form.name} ${form.group}`);
  const [restockFor, setRestockFor] = useState<{ id: string; qty: string } | null>(null);

  const load = () =>
    api<{ products: Product[]; groups: string[] }>("/staff/catalog")
      .then((r) => { setProducts(r.products); setGroups(r.groups); })
      .catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);

  const guard = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { toast(errorText(e), "error"); }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    guard(async () => {
      if (!form.kind) throw Object.assign(new Error(), { code: "kind_required" });
      const priceCents = pesos(form.price);
      const costCents = form.cost.trim() ? pesos(form.cost) : null;
      if (!Number.isFinite(priceCents) || priceCents < 0) throw Object.assign(new Error(), { code: "invalid_price" });
      if (costCents !== null && (!Number.isFinite(costCents) || costCents < 0)) throw Object.assign(new Error(), { code: "invalid_cost" });
      const { product } = await api<{ product: Product }>("/staff/catalog", {
        method: "POST",
        body: {
          name: form.name,
          category: (form.kind === "package" ? "other" : form.kind) as Category,
          package: form.kind === "package" ? { credits: form.credits.trim() ? Number(form.credits) : null, days: Number(form.days) } : undefined,
          group: form.kind === "merch" ? form.group || undefined : undefined,
          priceCents,
          costCents,
          initialStock: form.kind === "merch" && form.stock ? Number(form.stock) : undefined,
        },
      });
      toast(`${product.name} ya está a la venta`);
      setForm({ ...form, kind: null, name: "", price: "", cost: "", stock: "" });
      setAdding(false);
      load();
    });
  };

  const restock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockFor) return;
    guard(async () => {
      const { product } = await api<{ product: Product }>(`/staff/catalog/${restockFor.id}/stock`, {
        method: "POST",
        body: { movementId: crypto.randomUUID(), kind: "restock", qty: Math.abs(Number(restockFor.qty)) },
      });
      toast(`Entrada registrada: ${product.name} ahora tiene ${product.stock}`);
      setRestockFor(null);
      load();
    });
  };

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (products ?? []).filter((p) => (showHidden || p.active) && (!term || p.name.toLowerCase().includes(term) || p.group.toLowerCase().includes(term)));
  }, [products, q, showHidden]);
  const grouped = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of visible) m.set(p.group, [...(m.get(p.group) ?? []), p]);
    return [...m].sort(([a], [b]) => (a === "Smoothies" ? -1 : b === "Smoothies" ? 1 : a.localeCompare(b, "es")));
  }, [visible]);
  const hiddenCount = (products ?? []).filter((p) => !p.active).length;

  return (
    <main className="work">
      <WorkBar title={user.role === "admin" ? "Administración" : "Recepción"} user={user.name ?? user.email} nav={staffNav(user.role === "admin")} onLogout={onLogout} />
      <div className="page-head">
        <h1>Productos {products ? <span className="muted count">{products.filter((p) => p.active).length}</span> : null}</h1>
        <button className="primary" onClick={() => setAdding((v) => !v)}>{adding ? "Cerrar" : "Agregar producto"}</button>
      </div>

      {adding ? (
        <form className="panel product-form" onSubmit={create}>
          <div className="seg kind" role="radiogroup" aria-label="Tipo de producto">
            <button type="button" role="radio" aria-checked={form.kind === "merch"} className={form.kind === "merch" ? "on" : ""} onClick={() => setForm({ ...form, kind: "merch" })}>Producto de tienda</button>
            <button type="button" role="radio" aria-checked={form.kind === "smoothie"} className={form.kind === "smoothie" ? "on" : ""} onClick={() => setForm({ ...form, kind: "smoothie" })}>Smoothie</button>
            <button type="button" role="radio" aria-checked={form.kind === "other"} className={form.kind === "other" ? "on" : ""} onClick={() => setForm({ ...form, kind: "other" })}>Bebida sin sello</button>
            <button type="button" role="radio" aria-checked={form.kind === "package"} className={form.kind === "package" ? "on" : ""} onClick={() => setForm({ ...form, kind: "package" })}>Paquete de clases</button>
          </div>
          <p className={form.kind ? "muted hint" : "hint strong"}>
            {form.kind === "merch" ? "Pinzas, calcetas, ropa, botellas… Llevan inventario y no suman sellos." : form.kind === "smoothie" ? "Suma 1 sello por cada uno. No lleva inventario." : form.kind === "other" ? "Café, matcha y otras bebidas: se venden en Nueva venta pero no suman sellos ni llevan inventario." : form.kind === "package" ? "8 clases, mensualidad, First Time… Al venderlo en Nueva venta (con la clienta elegida) queda en su ficha con sus clases y su vencimiento, y entra a Finanzas." : "Primero elige qué es: un smoothie suma sellos; un producto de tienda lleva inventario; una bebida sin sello solo se vende."}
          </p>
          {looksLikeSmoothie ? <p className="warn">¿Es un smoothie? Elige <strong>Smoothie</strong> para que sume sellos a la clienta.</p> : null}
          <div className="form-row">
            <label><span className="tag">Nombre</span><input required autoFocus value={form.name} placeholder={form.kind === "merch" ? "Ej. Pinzas carey · par" : form.kind === "other" ? "Ej. Matcha latte" : form.kind === "package" ? "Ej. 8 Clases" : "Ej. Pumpkin Pulse"} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            {form.kind === "merch" ? (
              <label>
                <span className="tag">Grupo</span>
                <input list="groups" value={form.group} placeholder="Ej. Accesorios" onChange={(e) => setForm({ ...form, group: e.target.value })} />
                <datalist id="groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
              </label>
            ) : null}
            <label><span className="tag">Precio de venta</span><input required inputMode="decimal" placeholder="$" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
            <label><span className="tag">Costo <span className="muted">(opcional)</span></span><input inputMode="decimal" placeholder="Para ver el margen" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} /></label>
            {form.kind === "package" ? (
              <>
                <label><span className="tag">Clases <span className="muted">(vacío = ilimitado)</span></span><input inputMode="numeric" placeholder="Ilimitado" value={form.credits} onChange={(e) => setForm({ ...form, credits: e.target.value })} /></label>
                <label><span className="tag">Vigencia en días</span><input required inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label>
              </>
            ) : null}
            {form.kind === "merch" ? (
              <label><span className="tag">Piezas que tienes hoy</span><input inputMode="numeric" placeholder="0" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></label>
            ) : null}
          </div>
          {form.kind === "merch" ? <p className="muted hint">Para tallas o colores, un producto por variante: “Calcetas antiderrapantes · M”, “… · L”.</p> : null}
          <button type="submit" className="primary" disabled={!form.kind}>Agregar a la venta</button>
        </form>
      ) : null}

      <div className="filters">
        <input type="search" placeholder="Buscar producto o grupo" aria-label="Buscar producto" value={q} onChange={(e) => setQ(e.target.value)} />
        {hiddenCount ? (
          <label className="toggle"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Mostrar ocultos ({hiddenCount})</label>
        ) : null}
      </div>

      {error ? <p className="error">{error}</p> : null}
      {!products && !error ? <Loading /> : null}
      {products && products.length === 0 ? <Empty title="Aún no hay productos">Toca “Agregar producto” para dar de alta smoothies y artículos de tienda.</Empty> : null}
      {products && products.length > 0 && visible.length === 0 ? <Empty title={`Nada coincide con “${q}”`}>Revisa cómo se escribe o busca por grupo.</Empty> : null}

      {grouped.map(([group, items]) => (
        <section key={group} className="panel">
          <h2>{group} <span className="muted count">{items.length}</span></h2>
          <ul className="product-list">
            {items.map((p) => (
              <li key={p.id} className={p.active ? "" : "inactive"}>
                <a className="product-name" href={`/staff/productos/${p.id}`}>
                  <strong>{p.name}</strong>
                  {!p.active ? <span className="chip">Oculto</span> : null}
                </a>
                <span className="num">{mxn(p.priceCents)}{p.costCents != null ? <span className="muted block small">costo {mxn(p.costCents)}</span> : null}</span>
                {p.trackStock ? (
                  <span className={`stock${(p.stock ?? 0) <= 0 ? " out" : (p.stock ?? 0) <= 3 ? " low" : ""}`}>{(p.stock ?? 0) < 0 ? "Revisar conteo" : (p.stock ?? 0) === 0 ? "Agotado" : `${p.stock} ${p.stock === 1 ? "pza" : "pzas"}`}</span>
                ) : <span className="muted small">{p.package ? `${p.package.credits ?? "Ilimitadas"} ${p.package.credits === 1 ? "clase" : "clases"} · ${p.package.days} días` : p.earnsStamp ? "Da 1 sello" : "Sin inventario"}</span>}
                <span className="product-actions">
                  {p.trackStock ? <button className="link" onClick={() => setRestockFor({ id: p.id, qty: "" })}>Entrada</button> : null}
                  <a className="link" href={`/staff/productos/${p.id}`}>Ver detalle</a>
                </span>
                {restockFor?.id === p.id ? (
                  <form className="stock-form" onSubmit={restock}>
                    <input autoFocus required inputMode="numeric" aria-label="Piezas que llegaron" placeholder="Piezas que llegaron" value={restockFor.qty} onChange={(e) => setRestockFor({ ...restockFor, qty: e.target.value })} />
                    <button type="submit" className="primary">Registrar entrada</button>
                    <button type="button" className="link" onClick={() => setRestockFor(null)}>Cancelar</button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
