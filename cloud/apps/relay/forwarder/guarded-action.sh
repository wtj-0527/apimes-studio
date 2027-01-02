#!/bin/bash
# Run on the scheduler host with the operator environment and the installed app as cwd.
set -euo pipefail
target=${1:?primary or node id}
action=${2:?stop, restart, reboot or poweroff}
case "$action" in
  stop|restart|reboot|poweroff|resume) ;;
  *) exit 2 ;;
esac
case "$target" in
  primary)
    unit=${RELAY_SYSTEMD_UNIT:?}
    [[ $unit =~ ^[a-zA-Z0-9_@.][a-zA-Z0-9_.@-]*\.service$ ]] || exit 2
    ;;
  *)
    [[ $target =~ ^[a-z][a-z0-9]{0,30}$ ]] || exit 2
    prefix=APIMES_STUDIO_RELAY_${target^^}_
    hostvar=${prefix}SSH_HOST
    host=${!hostvar:-}
    if [[ $target == hk && -z $host ]]; then host=${RELAY_COMPOSE_SSH_HOST:?}; fi
    [[ $host =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
    ;;
esac

exec 9>>"${RELAY_OPERATOR_LOCK:?}"
flock -n 9
if [[ $action == resume ]]; then
  exec node dist/stop-gate.js "$target" resume </dev/null
fi
if [[ $target == primary ]]; then
  RELAY_EXPECTED_PID=$(systemctl show -p MainPID --value "$unit")
  [[ $RELAY_EXPECTED_PID =~ ^[1-9][0-9]*$ ]] || exit 1
  export RELAY_EXPECTED_PID
else
  genvar=${prefix}JOURNAL_GENERATION
  generation=${!genvar:?}
  [[ $generation =~ ^[a-zA-Z0-9_.-]{1,64}$ ]] || exit 2
fi
admission=$(node dist/stop-gate.js "$target" </dev/null)
[[ $admission =~ ^[a-f0-9-]{36}$ ]] || exit 1

if [[ $target == primary ]]; then
  generation=${APIMES_STUDIO_RELAY_JOURNAL_GENERATION:?}
  node dist/maintenance.js check-sealed "$generation" "$admission" </dev/null
  [[ $(systemctl show -p MainPID --value "$unit") == "$RELAY_EXPECTED_PID" ]] || exit 1
  systemctl stop "$unit"
  [[ $(systemctl show -p ActiveState --value "$unit") == inactive ]] || exit 1
  [[ $(systemctl show -p Result --value "$unit") == success ]] || exit 1
  [[ $(systemctl show -p ExecMainCode --value "$unit") == 1 ]] || exit 1
  [[ $(systemctl show -p ExecMainStatus --value "$unit") == 0 ]] || exit 1
  if [[ $action == restart ]]; then
    systemctl start "$unit"
    for _ in {1..15}; do
      if node dist/maintenance.js check-restarted "$generation" "$admission" </dev/null; then
        systemctl is-active --quiet "$unit"
        exit 0
      fi
      sleep 1
    done
    exit 1
  elif [[ $action != stop ]]; then
    systemctl "$action"
  fi
else
  ssh -o BatchMode=yes "$host" bash -s -- "$action" "$generation" "$admission" <<'REMOTE'
set -euo pipefail
{
  cd /opt/apimes-forwarder
  exec 8>>.manager.lock
  flock -n 8
  id=$(docker compose ps -q relay)
  [[ $id =~ ^[a-f0-9]{64}$ ]] || exit 1
  started=$(docker inspect -f '{{.State.StartedAt}}' "$id")
  docker compose exec -T relay node dist/maintenance.js check-sealed "$2" "$3" </dev/null
  [[ $(docker compose ps -q relay) == "$id" ]] || exit 1
  [[ $(docker inspect -f '{{.State.StartedAt}}' "$id") == "$started" ]] || exit 1
  docker compose stop relay
  [[ $(docker compose ps -aq relay) == "$id" ]] || exit 1
  stopped=$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}} {{.State.StartedAt}}' "$id")
  [[ $stopped == "exited 0 $started" ]] || { echo "Unexpected relay state: $stopped" >&2; exit 1; }
  case "$1" in
    restart)
      docker compose start relay
      for _ in {1..15}; do
        if docker compose exec -T relay node dist/maintenance.js check-restarted "$2" "$3" </dev/null; then
          [[ $(docker compose ps -q relay) == "$id" ]] || exit 1
          exit 0
        fi
        sleep 1
      done
      exit 1 ;;
    reboot|poweroff) systemctl "$1" ;;
  esac
} </dev/null
REMOTE
fi
