ALTER TABLE class_types ADD COLUMN description TEXT;
ALTER TABLE class_types ADD COLUMN duration_minutes INTEGER CHECK(duration_minutes BETWEEN 5 AND 240);
ALTER TABLE class_types ADD COLUMN level TEXT;
ALTER TABLE class_types ADD COLUMN image_url TEXT;
