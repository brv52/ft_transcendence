# lab-corp-breach / db: internal PostgreSQL. Holds the db flag and the ops SSH private key that
# unlocks the admin host. Port 5432 is never exposed; reachable only after pivoting through web.
FROM postgres:16-alpine
ENV POSTGRES_PASSWORD=postgres POSTGRES_HOST_AUTH_METHOD=md5
COPY --chmod=0400 ops_key /opt/ops_key
COPY --chmod=0755 entrypoint.sh /usr/local/bin/seed-entrypoint
ENTRYPOINT ["seed-entrypoint"]
EXPOSE 5432
