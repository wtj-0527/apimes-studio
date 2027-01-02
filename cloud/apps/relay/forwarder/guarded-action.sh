#!/bin/bash
# Run on the scheduler host with the operator environment and the installed app as cwd.
set -euo pipefail
target=${1:?primary or hk}
action=${2:?stop, restart, reboot or poweroff}
case "$action" in
  stop|restart|reboot|poweroff) ;;
  *) exit 2 ;;
esac
case "$target" in
  primary)
    unit=${RELAY_SYSTEMD_UNIT:?}
    [[ $unit =~ ^[a-zA-Z0-9_@.][a-zA-Z0-9_.@-]*\.service$ ]] || exit 2
    ;;
  hk)
    host=${RELAY_COMPOSE_SSH_HOST:?}
    [[ $host =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
    ;;
  *) exit 2 ;;
esac

exec 9>>"${RELAY_OPERATOR_LOCK:?}"
flock -n 9
if [[ $target == primary ]]; then
  RELAY_EXPECTED_PID=$(systemctl show -p MainPID --value "$unit")
  [[ $RELAY_EXPECTED_PID =~ ^[1-9][0-9]*$ ]] || exit 1
  export RELAY_EXPECTED_PID
else
  generation=${APIMES_STUDIO_RELAY_HK_JOURNAL_GENERATION:?}
  [[ $generation =~ ^[a-zA-Z0-9_.-]{1,64}$ ]] || exit 2
fi
node dist/stop-gate.js "$target"

if [[ $target == primary ]]; then
  [[ $(systemctl show -p MainPID --value "$unit") == "$RELAY_EXPECTED_PID" ]] || exit 1
  if [[ $action == restart ]]; then
    systemctl restart "$unit"
    exit 0
  fi
  systemctl stop "$unit"
  if [[ $action != stop ]]; then
    systemctl "$action"
  fi
else
  ssh -o BatchMode=yes "$host" bash -s -- "$action" "$generation" <<'REMOTE'
set -euo pipefail
cd /opt/apimes-forwarder
docker compose exec -T relay node dist/maintenance.js check-sealed "$2"
docker compose stop relay
case "$1" in
  restart) docker compose start relay ;;
  reboot|poweroff) systemctl "$1" ;;
esac
REMOTE
fi
