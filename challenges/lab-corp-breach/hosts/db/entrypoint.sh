#!/bin/sh
# Renders the seed SQL (db flag + the leaked ops SSH key) at boot, then unsets FLAG_DB before
# handing off to the stock postgres entrypoint, so no FLAG var survives in the running process.
set -eu
: "${FLAG_DB:=FLAG_db_not_set}"
mkdir -p /docker-entrypoint-initdb.d
{
  echo "CREATE DATABASE corp;"
  echo "\\connect corp"
  echo "CREATE TABLE secrets (name text PRIMARY KEY, value text NOT NULL);"
  echo "INSERT INTO secrets (name, value) VALUES ('db_flag', \$flag\$${FLAG_DB}\$flag\$);"
  echo "CREATE TABLE admins (username text PRIMARY KEY, ssh_key text NOT NULL);"
  printf "INSERT INTO admins (username, ssh_key) VALUES ('ops', \$key\$"
  cat /opt/ops_key
  echo "\$key\$);"
  echo "CREATE USER corp_app WITH PASSWORD \$pw\$${DB_PASSWORD:-corp_app_pw}\$pw\$;"
  echo "GRANT CONNECT ON DATABASE corp TO corp_app;"
  echo "\\connect corp"
  echo "GRANT SELECT ON ALL TABLES IN SCHEMA public TO corp_app;"
} > /docker-entrypoint-initdb.d/10-seed.sql
unset FLAG_DB
exec docker-entrypoint.sh postgres
