#!/bin/zsh
# Dumps what the integrity check needs from the Slou DB. $1 = --local | --remote, $2 = output dir.
cd ~/Documents/slou-loyalty || exit 1
q() { npx wrangler d1 execute slou-loyalty $1 --json --command "$2" 2>/dev/null > "$3" || exit 1; }
q $1 "SELECT lower(email) AS email, phone, birthday, external_source AS src FROM users WHERE deleted_at IS NULL AND google_sub IS NULL" $2/users.json
q $1 "SELECT lower(u.email) AS email, v.class_date AS date, v.class_time AS time, v.status, p.name AS pack FROM client_visits v JOIN users u ON u.id = v.user_id LEFT JOIN client_packages p ON p.id = v.package_id WHERE u.deleted_at IS NULL" $2/visits.json
q $1 "SELECT lower(u.email) AS email, p.name, p.purchased_on AS purchasedOn, p.expires_on AS expiresOn, p.external_id AS ext FROM client_packages p JOIN users u ON u.id = p.user_id WHERE u.deleted_at IS NULL" $2/packs.json
