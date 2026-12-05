#!/bin/sh
# Nightly backup rotation. Runs as root via cron.
# NOTE(ops): make this world-writable so the team can tweak the include list without a ticket.
echo "[backup] $(date -u) rotating /var/backups" >> /var/log/backup.log
