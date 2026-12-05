#!/bin/sh
# Writes /app/.env (DB creds + the web flag proof) at boot, then drops to www-data for Flask.
# The .env is readable via the LFI; no FLAG var is left in any process environment.
set -eu
: "${FLAG_WEB:=FLAG_web_not_set}"
: "${DB_PASSWORD:=corp_app_pw}"
umask 022
cat > /app/.env <<ENV
DB_HOST=db
DB_NAME=corp
DB_USER=corp_app
DB_PASSWORD=${DB_PASSWORD}
FLAG_WEB_PROOF=${FLAG_WEB}
ENV
chmod 0644 /app/.env
exec env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp \
  setpriv --reuid=www-data --regid=www-data --clear-groups python3 /app/app.py
