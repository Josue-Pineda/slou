-- Comunidad: the studio's posts (its blog in the app), with likes and comments
-- from clients. Reports, blocks and bans are what App Review asks of any app
-- with user comments (guideline 1.2).
CREATE TABLE posts (
  id          TEXT PRIMARY KEY,
  author_id   TEXT NOT NULL REFERENCES users (id),
  title       TEXT,
  body        TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX idx_posts_feed ON posts (pinned DESC, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE post_likes (
  post_id     TEXT NOT NULL REFERENCES posts (id),
  user_id     TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE post_comments (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL REFERENCES posts (id),
  user_id     TEXT NOT NULL REFERENCES users (id),
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  hidden_at   TEXT,
  hidden_by   TEXT REFERENCES users (id)
);
CREATE INDEX idx_comments_post ON post_comments (post_id, created_at);
CREATE INDEX idx_comments_user ON post_comments (user_id, created_at);

CREATE TABLE comment_reports (
  id           TEXT PRIMARY KEY,
  comment_id   TEXT NOT NULL REFERENCES post_comments (id),
  reporter_id  TEXT NOT NULL REFERENCES users (id),
  reason       TEXT,
  created_at   TEXT NOT NULL,
  resolved_at  TEXT,
  UNIQUE (comment_id, reporter_id)
);
CREATE INDEX idx_reports_open ON comment_reports (created_at) WHERE resolved_at IS NULL;

CREATE TABLE user_blocks (
  user_id     TEXT NOT NULL REFERENCES users (id),
  blocked_id  TEXT NOT NULL REFERENCES users (id),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, blocked_id)
);

ALTER TABLE users ADD COLUMN community_banned_at TEXT;
