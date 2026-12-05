#!/bin/sh
# Runs as root: plant the flags with the right owners and modes, then start the services with an
# empty environment so no process (not even PID 1) carries a FLAG variable.
set -eu
umask 077
# Defaults kept brace-free: a `}` inside a ${VAR:-default} would close the expansion early.
: "${FLAG_USER:=FLAG_user_not_set}"
: "${FLAG_ROOT:=FLAG_root_not_set}"
printf '%s\n' "$FLAG_USER" > /home/keeper/user.txt
chown keeper:keeper /home/keeper/user.txt
chmod 0400 /home/keeper/user.txt
printf '%s\n' "$FLAG_ROOT" > /root/root.txt
chmod 0400 /root/root.txt
exec env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin supervisord -c /etc/supervisor/supervisord.conf
