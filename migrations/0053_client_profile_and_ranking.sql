ALTER TABLE users ADD COLUMN visit_ranking_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (visit_ranking_opt_in IN (0, 1));

CREATE TABLE client_profile_photos (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  jpeg BLOB NOT NULL
);

CREATE TRIGGER clear_client_profile_on_delete
AFTER UPDATE OF deleted_at ON users
WHEN NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM client_profile_photos WHERE user_id = NEW.id;
  UPDATE users SET visit_ranking_opt_in = 0 WHERE id = NEW.id;
END;
