import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";
import { isEventId } from "./rules";

export interface ProductRow {
  id: string;
  name: string;
  category: "smoothie" | "merch" | "other";
  price_cents: number;
  earns_stamp: number;
  track_stock: number;
  active: number;
  sort: number;
  stock: number | null;
}

const CATEGORIES = ["smoothie", "merch", "other"] as const;

export const PRODUCT_SELECT = `
  SELECT p.id, p.name, p.category, p.price_cents, p.earns_stamp, p.track_stock, p.active, p.sort,
         CASE WHEN p.track_stock = 1
              THEN (SELECT COALESCE(SUM(m.qty), 0) FROM inventory_movements m WHERE m.product_id = p.id)
         END AS stock
  FROM products p`;

export const productView = (p: ProductRow) => ({
  id: p.id,
  name: p.name,
  category: p.category,
  priceCents: p.price_cents,
  earnsStamp: p.earns_stamp === 1,
  trackStock: p.track_stock === 1,
  active: p.active === 1,
  sort: p.sort,
  stock: p.stock,
});

const cleanProductName = (v: unknown) => {
  if (typeof v !== "string") return null;
  const n = v.trim().replace(/\s+/g, " ");
  return n.length >= 1 && n.length <= 60 ? n : null;
};
const isPrice = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1_000_000;

export function registerProductRoutes(app: Hono<AppEnv>) {
  // Public: the smoothie names for the "favorite smoothie" question at sign-up.
  app.get("/menu", async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name FROM products WHERE active = 1 AND category = 'smoothie' ORDER BY sort, name",
    ).all<{ id: string; name: string }>();
    return c.json({ smoothies: results });
  });

  app.get("/staff/products", requireRole("staff"), async (c) => {
    const { results } = await c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.active = 1 ORDER BY p.category, p.sort, p.name`).all<ProductRow>();
    return c.json({ products: results.map(productView) });
  });

  app.get("/admin/products", requireRole("admin"), async (c) => {
    const { results } = await c.env.DB.prepare(`${PRODUCT_SELECT} ORDER BY p.active DESC, p.category, p.sort, p.name`).all<ProductRow>();
    return c.json({ products: results.map(productView) });
  });

  app.post("/admin/products", requireRole("admin"), async (c) => {
    const b = await c.req.json<{ name?: string; category?: string; priceCents?: number; trackStock?: boolean; initialStock?: number }>();
    const name = cleanProductName(b.name);
    const category = CATEGORIES.find((k) => k === b.category);
    if (!name) return c.json({ error: "invalid_product_name" }, 400);
    if (!category) return c.json({ error: "invalid_category" }, 400);
    if (!isPrice(b.priceCents)) return c.json({ error: "invalid_price" }, 400);
    // Smoothies earn stamps and are made to order; merch is counted.
    const trackStock = b.trackStock ?? category === "merch";
    const id = crypto.randomUUID();
    const stmts = [
      c.env.DB.prepare(
        "INSERT INTO products (id, name, category, price_cents, earns_stamp, track_stock, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, name, category, b.priceCents, category === "smoothie" ? 1 : 0, trackStock ? 1 : 0, now()),
    ];
    if (trackStock && Number.isInteger(b.initialStock) && b.initialStock! > 0) {
      stmts.push(
        c.env.DB.prepare(
          "INSERT INTO inventory_movements (id, product_id, qty, kind, staff_id, note, created_at) VALUES (?, ?, ?, 'restock', ?, 'Inventario inicial', ?)",
        ).bind(crypto.randomUUID(), id, b.initialStock, c.get("user").id, now()),
      );
    }
    await c.env.DB.batch(stmts);
    const row = await c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(id).first<ProductRow>();
    return c.json({ product: productView(row!) });
  });

  app.patch("/admin/products/:id", requireRole("admin"), async (c) => {
    const id = c.req.param("id");
    const current = await c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(id).first<ProductRow>();
    if (!current) return c.json({ error: "product_not_found" }, 404);
    const b = await c.req.json<{ name?: string; priceCents?: number; active?: boolean; trackStock?: boolean; sort?: number }>();
    const name = b.name === undefined ? current.name : cleanProductName(b.name);
    if (!name) return c.json({ error: "invalid_product_name" }, 400);
    if (b.priceCents !== undefined && !isPrice(b.priceCents)) return c.json({ error: "invalid_price" }, 400);
    await c.env.DB.prepare("UPDATE products SET name = ?, price_cents = ?, active = ?, track_stock = ?, sort = ? WHERE id = ?")
      .bind(
        name,
        b.priceCents ?? current.price_cents,
        b.active === undefined ? current.active : b.active ? 1 : 0,
        b.trackStock === undefined ? current.track_stock : b.trackStock ? 1 : 0,
        Number.isInteger(b.sort) ? b.sort : current.sort,
        id,
      )
      .run();
    const row = await c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(id).first<ProductRow>();
    return c.json({ product: productView(row!) });
  });

  // Restock (+n) or count correction (±n, with a note). Never an overwrite.
  app.post("/admin/products/:id/stock", requireRole("admin"), async (c) => {
    const id = c.req.param("id");
    const b = await c.req.json<{ movementId?: string; qty?: number; kind?: string; note?: string }>();
    if (!isEventId(b.movementId)) return c.json({ error: "invalid_event_id" }, 400);
    if (b.kind !== "restock" && b.kind !== "adjust") return c.json({ error: "invalid_kind" }, 400);
    if (!Number.isInteger(b.qty) || b.qty === 0 || Math.abs(b.qty!) > 10_000) return c.json({ error: "invalid_qty" }, 400);
    if (b.kind === "restock" && b.qty! < 0) return c.json({ error: "invalid_qty" }, 400);
    if (b.kind === "adjust" && !b.note?.trim()) return c.json({ error: "note_required" }, 400);
    const product = await c.env.DB.prepare("SELECT track_stock FROM products WHERE id = ?").bind(id).first<{ track_stock: number }>();
    if (!product) return c.json({ error: "product_not_found" }, 404);
    if (!product.track_stock) return c.json({ error: "stock_not_tracked" }, 400);
    await c.env.DB.prepare(
      "INSERT OR IGNORE INTO inventory_movements (id, product_id, qty, kind, staff_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(b.movementId, id, b.qty, b.kind, c.get("user").id, b.note?.trim() || null, now())
      .run();
    const row = await c.env.DB.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).bind(id).first<ProductRow>();
    return c.json({ product: productView(row!) });
  });
}
