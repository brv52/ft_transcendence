#!/bin/sh
# Plants the root flag (root:400) and starts sshd + cron under an empty environment, so no FLAG
# variable is visible to any process.
set -eu
umask 077
: "${FLAG_ROOT:=FLAG_root_not_set}"
printf '%s\n' "$FLAG_ROOT" > /root/root.txt
chmod 0400 /root/root.txt
exec env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin supervisord -c /etc/supervisor/supervisord.conf
