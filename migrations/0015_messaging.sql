-- WhatsApp follow-ups. Today (option A) a person sends each message from the
-- studio's own WhatsApp through a wa.me link; later (option B) the same queue,
-- templates and log are sent by the WhatsApp Cloud API. Nothing here depends on
-- which channel delivers the message.

-- Customers that come from another system (Fitune today) keep its id, so a
-- re-import updates them instead of creating duplicates.
ALTER TABLE users ADD COLUMN external_source TEXT;
ALTER TABLE users ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX idx_users_external ON users (external_source, external_id) WHERE external_id IS NOT NULL;

-- A package a customer bought (e.g. "SLOU First Time", 2 credits) and the
-- classes she took with it. Imported from Fitune for now; the app will create
-- them itself once it takes over bookings.
CREATE TABLE client_packages (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id),
  source          TEXT NOT NULL,             -- 'fitune' | 'slou'
  external_id     TEXT,
  name            TEXT NOT NULL,
  credits_total   INTEGER,
  purchased_on    TEXT,                      -- YYYY-MM-DD
  expires_on      TEXT,                      -- YYYY-MM-DD; NULL = no expiry
  created_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_packages_external ON client_packages (source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_packages_user ON client_packages (user_id);

CREATE TABLE client_visits (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id),
  package_id      TEXT REFERENCES client_packages (id),
  source          TEXT NOT NULL,
  external_id     TEXT,
  class_date      TEXT NOT NULL,             -- YYYY-MM-DD
  class_time      TEXT,                      -- HH:MM
  class_name      TEXT,
  status          TEXT NOT NULL CHECK (status IN ('attended', 'booked', 'cancelled', 'no_show')),
  created_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_visits_external ON client_visits (source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_visits_package ON client_visits (package_id, class_date);

-- What a message says. {nombre}, {vence}, {estudio}… are filled per customer.
-- wa_template_* are only used by the Cloud API (option B): Meta requires every
-- business-initiated message to be a pre-approved template with ordered params.
CREATE TABLE message_templates (
  key               TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  body              TEXT NOT NULL,
  purpose           TEXT NOT NULL CHECK (purpose IN ('utility', 'marketing')),
  wa_template_name  TEXT,
  wa_params         TEXT,                    -- comma list, in template order: 'nombre,vence'
  wa_language       TEXT NOT NULL DEFAULT 'es_MX',
  active            INTEGER NOT NULL DEFAULT 1,
  updated_by        TEXT REFERENCES users (id),
  updated_at        TEXT
);

-- One row per message to one customer. trigger_key makes every follow-up
-- happen once: a customer gets "after first class" for a package only once,
-- whether it was sent, skipped, or (later) delivered by the API.
CREATE TABLE message_log (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users (id),
  template_key        TEXT REFERENCES message_templates (key),
  trigger_key         TEXT,
  channel             TEXT NOT NULL CHECK (channel IN ('whatsapp_link', 'whatsapp_api')),
  phone               TEXT NOT NULL,
  body                TEXT NOT NULL,
  status              TEXT NOT NULL CHECK (status IN ('sent', 'skipped', 'queued', 'delivered', 'read', 'failed')),
  provider_message_id TEXT,
  error               TEXT,
  sent_by             TEXT REFERENCES users (id),
  created_at          TEXT NOT NULL,
  voided_at           TEXT
);
CREATE UNIQUE INDEX idx_message_trigger ON message_log (user_id, trigger_key) WHERE trigger_key IS NOT NULL AND voided_at IS NULL;
CREATE INDEX idx_message_user ON message_log (user_id, created_at);

INSERT INTO message_templates (key, name, body, purpose, wa_params) VALUES
 ('first_time_after_1', 'First Time · después de la 1ª clase',
  '¡Hola {nombre}! 🤍 Gracias por venir a tu primera clase en SLOU. Te recordamos que tu segunda clase del paquete First Time vence el {vence}. ¿Quieres que te ayudemos a reservarla?',
  'utility', 'nombre,vence'),
 ('first_time_after_2', 'First Time · después de la 2ª clase',
  '¡Hola {nombre}! 🤍 Ya completaste tu paquete First Time en SLOU. Nos encantaría saber cómo te sentiste en tus clases y qué estás buscando: ¿fuerza, postura, flexibilidad, relajarte? Con gusto te recomendamos el paquete que mejor te quede.',
  'marketing', 'nombre');
