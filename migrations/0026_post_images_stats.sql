-- Photos in Comunidad posts. Kept in D1 for now (one row each, ≤1.5 MB, the
-- app shrinks them before upload); R2 is the place once there are many.
-- A photo is uploaded first and attached when the post is published; ones
-- never attached are cleaned up after a day.
CREATE TABLE post_images (
  id           TEXT PRIMARY KEY,
  post_id      TEXT REFERENCES posts (id),
  position     INTEGER NOT NULL DEFAULT 0,
  mime         TEXT NOT NULL,
  data         BLOB NOT NULL,
  width        INTEGER,
  height       INTEGER,
  uploaded_by  TEXT NOT NULL REFERENCES users (id),
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_post_images_post ON post_images (post_id, position);
CREATE INDEX idx_post_images_orphan ON post_images (created_at) WHERE post_id IS NULL;
