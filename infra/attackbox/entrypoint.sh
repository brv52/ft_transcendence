#!/bin/sh
# Checker mode: run the given command (the solver) instead of the terminal.
if [ "$#" -gt 0 ]; then exec "$@"; fi

: "${TTYD_PASSWORD:?TTYD_PASSWORD is required}"
cred="${TTYD_USER}:${TTYD_PASSWORD}"
# Keep the credential out of the shells ttyd spawns (it only guards the box's own terminal).
unset TTYD_PASSWORD
exec ttyd --port "$TTYD_PORT" --base-path "$TTYD_BASE" --credential "$cred" --writable \
  --client-option titleFixed="FlagHub attackbox" --client-option disableLeaveAlert=true \
  bash -l
