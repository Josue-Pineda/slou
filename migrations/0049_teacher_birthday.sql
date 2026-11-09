-- Teachers' birthdays for the admin home ("Cumpleaños"), 'MM-DD' with no year,
-- like users.birthday. Teachers are not always app users, so it lives here too.
ALTER TABLE teachers ADD COLUMN birthday TEXT;
