CREATE TABLE class_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
INSERT INTO class_types (id, name) VALUES ('class-default', 'Pilates');
INSERT OR IGNORE INTO class_types (id, name)
SELECT lower(hex(randomblob(16))), trim(class_name) FROM (
  SELECT class_name FROM class_schedule UNION SELECT class_name FROM class_day_plan
) WHERE class_name IS NOT NULL AND trim(class_name) <> '';
ALTER TABLE class_schedule ADD COLUMN class_type_id TEXT REFERENCES class_types(id);
ALTER TABLE class_day_plan ADD COLUMN class_type_id TEXT REFERENCES class_types(id);
UPDATE class_schedule SET class_type_id = 'class-default';
UPDATE class_day_plan SET class_type_id = 'class-default';
UPDATE class_schedule SET class_type_id = (SELECT id FROM class_types WHERE name = trim(class_schedule.class_name) COLLATE NOCASE) WHERE trim(COALESCE(class_name, '')) <> '';
UPDATE class_day_plan SET class_type_id = (SELECT id FROM class_types WHERE name = trim(class_day_plan.class_name) COLLATE NOCASE) WHERE trim(COALESCE(class_name, '')) <> '';
UPDATE class_schedule SET class_name = (SELECT name FROM class_types WHERE id = class_type_id);
UPDATE class_day_plan SET class_name = (SELECT name FROM class_types WHERE id = class_type_id);
-- Keep legacy readers (push reminders included) consistent with the catalog.
CREATE TRIGGER class_type_rename AFTER UPDATE OF name ON class_types BEGIN
  UPDATE class_schedule SET class_name = NEW.name WHERE class_type_id = NEW.id;
  UPDATE class_day_plan SET class_name = NEW.name WHERE class_type_id = NEW.id;
END;
CREATE TRIGGER class_schedule_type_insert AFTER INSERT ON class_schedule BEGIN
  UPDATE class_schedule SET class_type_id = COALESCE(NEW.class_type_id, 'class-default'), class_name = (SELECT name FROM class_types WHERE id = COALESCE(NEW.class_type_id, 'class-default')) WHERE id = NEW.id;
END;
CREATE TRIGGER class_plan_type_insert AFTER INSERT ON class_day_plan BEGIN
  UPDATE class_day_plan SET class_type_id = COALESCE(NEW.class_type_id, 'class-default'), class_name = (SELECT name FROM class_types WHERE id = COALESCE(NEW.class_type_id, 'class-default')) WHERE id = NEW.id;
END;
INSERT INTO studio_settings (key, value) VALUES ('studio_class_group_name', 'Estudio');
CREATE TABLE class_group_rates (
  source_id TEXT NOT NULL REFERENCES income_sources(id),
  starts_on TEXT NOT NULL,
  rate_cents INTEGER NOT NULL CHECK (rate_cents >= 0 AND rate_cents <= 100000000),
  PRIMARY KEY (source_id, starts_on)
);
INSERT INTO class_group_rates (source_id, starts_on, rate_cents)
SELECT id, '0000-01-01', class_rate_cents FROM income_sources WHERE class_rate_cents IS NOT NULL;
