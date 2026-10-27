import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { requireRole } from "./auth";
import { now } from "./db";

// Comunidad: the studio posts (news, tips, events) and clients like and
// comment. Only staff write posts; clients write comments. What App Review
// asks of user content (guideline 1.2) is here: a word filter, reporting a
// comment, blocking a person, and staff hiding comments or banning a commenter.

const MAX_COMMENT = 500;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 1_500_000;
// Recognized by their first bytes, not by what the client says they are.
const IMAGE_TYPES: [string, number[]][] = [["image/jpeg", [0xff, 0xd8, 0xff]], ["image/png", [0x89, 0x50, 0x4e, 0x47]], ["image/webp", [0x52, 0x49, 0x46, 0x46]]];
const imageType = (b: Uint8Array) => IMAGE_TYPES.find(([, sig]) => sig.every((v, i) => b[i] === v))?.[0] ?? null;
// The post's photos, in order, as a JSON array of ids.
const IMAGES_SQL = `(SELECT json_group_array(id) FROM (SELECT id FROM post_images i WHERE i.post_id = p.id ORDER BY i.position))`;
const withImages = (p: Record<string, unknown>) => ({ ...p, images: JSON.parse(String(p.images ?? "[]")) as string[] });
const MAX_COMMENTS_PER_HOUR = 10;
const PAGE = 20;

// Words that never go up as written. Short on purpose: the reports and the
// staff's hide button handle the rest.
const BLOCKED = ["pendej", "put[ao]", "verga", "chingad", "culer[oa]", "mierda", "zorra", "naco", "estúpid", "idiota", "malparid", "cabr[oó]n"];
const BLOCKED_RE = new RegExp(`\\b(${BLOCKED.join("|")})`, "i");
export const isClean = (text: string) => !BLOCKED_RE.test(text.normalize("NFC"));

// "Ana P." — comments show who wrote them without the full surname.
const SHORT_NAME = `TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(SUBSTR(u.last_name, 1, 1) || '.', ''))`;

export function registerCommunityRoutes(app: Hono<AppEnv>) {
  const member = requireRole("customer");
  const staff = requireRole("staff");

  // The feed, pinned first, then newest; `before` pages back by date.
  app.get("/community/posts", member, async (c) => {
    const me = c.get("user").id;
    const before = c.req.query("before") ?? "9999";
    const { results } = await c.env.DB.prepare(
      `SELECT p.id, p.title, p.body, p.pinned, p.created_at AS createdAt, ${IMAGES_SQL} AS images,
              (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS likes,
              (SELECT COUNT(*) FROM post_comments k WHERE k.post_id = p.id AND k.hidden_at IS NULL) AS comments,
              EXISTS (SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = ?1) AS liked
       FROM posts p WHERE p.deleted_at IS NULL AND p.created_at < ?2
       ORDER BY p.pinned DESC, p.created_at DESC LIMIT ${PAGE}`,
    ).bind(me, before).all();
    return c.json({ posts: results.map((p) => withImages({ ...p, pinned: p.pinned === 1, liked: p.liked === 1 })) });
  });

  // One post with its comments. Hidden comments and people she blocked are left out;
  // staff see hidden ones marked, to undo a mistake.
  app.get("/community/posts/:id", member, async (c) => {
    const user = c.get("user");
    const isStaff = user.role !== "customer";
    const post = await c.env.DB.prepare(
      `SELECT p.id, p.title, p.body, p.pinned, p.created_at AS createdAt, ${IMAGES_SQL} AS images,
              (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS likes,
              EXISTS (SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = ?2) AS liked
       FROM posts p WHERE p.id = ?1 AND p.deleted_at IS NULL`,
    ).bind(c.req.param("id"), user.id).first<Record<string, unknown>>();
    if (!post) return c.json({ error: "not_found" }, 404);
    const { results } = await c.env.DB.prepare(
      `SELECT k.id, k.body, k.created_at AS createdAt, k.user_id AS userId, ${SHORT_NAME} AS author,
              k.hidden_at IS NOT NULL AS hidden, k.user_id = ?2 AS mine
       FROM post_comments k JOIN users u ON u.id = k.user_id
       WHERE k.post_id = ?1 AND (k.hidden_at IS NULL OR ?3)
         AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.user_id = ?2 AND b.blocked_id = k.user_id)
       ORDER BY k.created_at`,
    ).bind(post.id, user.id, isStaff ? 1 : 0).all<Record<string, unknown>>();
    return c.json({
      post: withImages({ ...post, pinned: post.pinned === 1, liked: post.liked === 1 }),
      comments: results.map((k) => ({ ...k, hidden: k.hidden === 1, mine: k.mine === 1 })),
    });
  });

  // A photo for a post being written: the raw image as the request body.
  app.post("/community/images", staff, async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const mime = imageType(bytes);
    if (!mime) return c.json({ error: "invalid_image" }, 400);
    if (bytes.length > MAX_IMAGE_BYTES) return c.json({ error: "image_too_large" }, 413);
    const size = (k: string) => { const v = Number(c.req.query(k)); return Number.isInteger(v) && v > 0 && v < 20000 ? v : null; };
    const id = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM post_images WHERE post_id IS NULL AND created_at < ?").bind(new Date(Date.now() - 86_400_000).toISOString()),
      c.env.DB.prepare("INSERT INTO post_images (id, mime, data, width, height, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id, mime, bytes, size("w"), size("h"), c.get("user").id, now()),
    ]);
    return c.json({ id });
  });

  // Photos are public by their random id (like any image link), so the app's
  // image cache can keep them; they never change, so they cache for a year.
  app.get("/community/images/:id", async (c) => {
    const row = await c.env.DB.prepare("SELECT mime, data FROM post_images WHERE id = ? AND post_id IS NOT NULL").bind(c.req.param("id")).first<{ mime: string; data: ArrayBuffer | number[] }>();
    if (!row) return c.json({ error: "not_found" }, 404);
    const body = row.data instanceof ArrayBuffer ? row.data : new Uint8Array(row.data);
    return new Response(body, { headers: { "Content-Type": row.mime, "Cache-Control": "public, max-age=31536000, immutable" } });
  });

  app.post("/community/posts", staff, async (c) => {
    const b = await c.req.json<{ title?: string; body?: string; pinned?: boolean; imageIds?: unknown }>();
    const body = (b.body ?? "").trim(), title = (b.title ?? "").trim() || null;
    const imageIds = Array.isArray(b.imageIds) ? b.imageIds.filter((v): v is string => typeof v === "string") : [];
    if (imageIds.length > MAX_IMAGES) return c.json({ error: "too_many_images" }, 400);
    if ((!body && !imageIds.length) || body.length > 5000 || (title && title.length > 120)) return c.json({ error: "invalid_post" }, 400);
    const id = crypto.randomUUID(), staffId = c.get("user").id;
    const res = await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO posts (id, author_id, title, body, pinned, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, staffId, title, body, b.pinned ? 1 : 0, now()),
      ...imageIds.map((img, i) => c.env.DB.prepare("UPDATE post_images SET post_id = ?, position = ? WHERE id = ? AND post_id IS NULL").bind(id, i, img)),
    ]);
    const attached = res.slice(1).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
    return c.json({ id, images: attached });
  });

  app.delete("/community/posts/:id", staff, async (c) => {
    await c.env.DB.prepare("UPDATE posts SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL").bind(now(), c.req.param("id")).run();
    return c.json({ ok: true });
  });

  app.post("/community/posts/:id/like", member, async (c) => {
    const { on } = await c.req.json<{ on?: boolean }>();
    const id = c.req.param("id"), me = c.get("user").id;
    await (on === false
      ? c.env.DB.prepare("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?").bind(id, me)
      : c.env.DB.prepare("INSERT INTO post_likes (post_id, user_id, created_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?1 AND deleted_at IS NULL) ON CONFLICT DO NOTHING").bind(id, me, now())
    ).run();
    return c.json({ ok: true });
  });

  app.post("/community/posts/:id/comments", member, async (c) => {
    const user = c.get("user");
    const body = ((await c.req.json<{ body?: string }>()).body ?? "").trim();
    if (!body || body.length > MAX_COMMENT) return c.json({ error: "invalid_comment" }, 400);
    if (!isClean(body)) return c.json({ error: "comment_blocked" }, 400);
    const u = await c.env.DB.prepare(
      `SELECT community_banned_at AS banned,
              (SELECT COUNT(*) FROM post_comments WHERE user_id = ?1 AND created_at > ?2) AS recent
       FROM users WHERE id = ?1`,
    ).bind(user.id, new Date(Date.now() - 3_600_000).toISOString()).first<{ banned: string | null; recent: number }>();
    if (u?.banned) return c.json({ error: "community_banned" }, 403);
    if ((u?.recent ?? 0) >= MAX_COMMENTS_PER_HOUR) return c.json({ error: "too_many_comments" }, 429);
    const post = await c.env.DB.prepare("SELECT 1 FROM posts WHERE id = ? AND deleted_at IS NULL").bind(c.req.param("id")).first();
    if (!post) return c.json({ error: "not_found" }, 404);
    const id = crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO post_comments (id, post_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(id, c.req.param("id"), user.id, body, now()).run();
    return c.json({ id });
  });

  // Her own comment goes away; staff hide anyone's (kept, to undo).
  app.delete("/community/comments/:id", member, async (c) => {
    const user = c.get("user");
    const res = user.role === "customer"
      ? await c.env.DB.prepare("DELETE FROM post_comments WHERE id = ? AND user_id = ? AND NOT EXISTS (SELECT 1 FROM comment_reports r WHERE r.comment_id = post_comments.id)").bind(c.req.param("id"), user.id).run()
      : await c.env.DB.prepare("UPDATE post_comments SET hidden_at = ?, hidden_by = ? WHERE id = ?").bind(now(), user.id, c.req.param("id")).run();
    if (!res.meta.changes && user.role === "customer") {
      // A reported comment is hidden instead of deleted, so the report keeps its evidence.
      await c.env.DB.prepare("UPDATE post_comments SET hidden_at = ?, hidden_by = ? WHERE id = ? AND user_id = ?").bind(now(), user.id, c.req.param("id"), user.id).run();
    }
    return c.json({ ok: true });
  });

  app.post("/staff/community/comments/:id/restore", staff, async (c) => {
    await c.env.DB.prepare("UPDATE post_comments SET hidden_at = NULL, hidden_by = NULL WHERE id = ?").bind(c.req.param("id")).run();
    return c.json({ ok: true });
  });

  app.post("/community/comments/:id/report", member, async (c) => {
    const { reason } = await c.req.json<{ reason?: string }>().catch(() => ({ reason: undefined }));
    const exists = await c.env.DB.prepare("SELECT 1 FROM post_comments WHERE id = ?").bind(c.req.param("id")).first();
    if (!exists) return c.json({ error: "not_found" }, 404);
    await c.env.DB.prepare(
      "INSERT INTO comment_reports (id, comment_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
    ).bind(crypto.randomUUID(), c.req.param("id"), c.get("user").id, (reason ?? "").slice(0, 200) || null, now()).run();
    return c.json({ ok: true });
  });

  // She stops seeing that person's comments (the person is not told).
  app.post("/community/users/:id/block", member, async (c) => {
    const me = c.get("user").id, other = c.req.param("id");
    if (other === me) return c.json({ error: "invalid_block" }, 400);
    await c.env.DB.prepare("INSERT INTO user_blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(me, other, now()).run();
    return c.json({ ok: true });
  });

  // Moderation: open reports, oldest first, with the comment and who wrote it.
  app.get("/staff/community/reports", staff, async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT r.id, r.reason, r.created_at AS createdAt, k.id AS commentId, k.body, k.hidden_at IS NOT NULL AS hidden,
              k.user_id AS authorId, ${SHORT_NAME} AS author, p.title AS postTitle,
              (SELECT COUNT(*) FROM comment_reports x WHERE x.comment_id = k.id AND x.resolved_at IS NULL) AS reports
       FROM comment_reports r JOIN post_comments k ON k.id = r.comment_id JOIN users u ON u.id = k.user_id JOIN posts p ON p.id = k.post_id
       WHERE r.resolved_at IS NULL GROUP BY k.id ORDER BY r.created_at`,
    ).all<Record<string, unknown>>();
    return c.json({ reports: results.map((r) => ({ ...r, hidden: r.hidden === 1 })) });
  });

  // Closes every report on a comment: keep it, hide it, and optionally stop its author from commenting.
  app.post("/staff/community/comments/:id/resolve", staff, async (c) => {
    const { hide, ban } = await c.req.json<{ hide?: boolean; ban?: boolean }>();
    const id = c.req.param("id"), staffId = c.get("user").id, at = now();
    const stmts = [c.env.DB.prepare("UPDATE comment_reports SET resolved_at = ? WHERE comment_id = ? AND resolved_at IS NULL").bind(at, id)];
    if (hide) stmts.push(c.env.DB.prepare("UPDATE post_comments SET hidden_at = ?, hidden_by = ? WHERE id = ? AND hidden_at IS NULL").bind(at, staffId, id));
    if (ban) stmts.push(c.env.DB.prepare("UPDATE users SET community_banned_at = ? WHERE id = (SELECT user_id FROM post_comments WHERE id = ?) AND community_banned_at IS NULL").bind(at, id));
    await c.env.DB.batch(stmts);
    return c.json({ ok: true });
  });
}
