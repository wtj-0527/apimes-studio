#!/usr/bin/env bash
# Host side of connector-deploy.yml, installed as the SSH forced command (connector-owner-todo.md, 自动部署).
#   version                           print this script's SHA-256
#   preflight deploy|install          read-only check of access, unit, runtime, database, disk and deploy-state
#   recover                           finish an interrupted deploy: restart or roll back only when provably safe
#   deploy|install <commit> <sha256>  verify and stage the artifact (tgz on stdin), then switch outside the SSH session
#   switch <id>                       run by systemd-run: stop, back up, switch, start, verify, roll back only when safe
# deploy-state phases: staged (service untouched) -> stopping (service may be down, current unchanged)
#   -> switching (current may point at the new release) -> removed on success, or blocked.
# Reads only the CONNECTOR_DATABASE line of the unit's EnvironmentFile and never prints any of it.
# SQLite work uses python3's sqlite3 module (backup API); the host has no sqlite3 CLI.
set -euo pipefail
set +x
umask 022

ROOT="${CONNECTOR_DEPLOY_ROOT:-/opt/apimes-connector}"
BACKUPS="${CONNECTOR_DEPLOY_BACKUPS:-/var/backups/apimes-connector}"
SYSTEMCTL="${CONNECTOR_DEPLOY_SYSTEMCTL:-systemctl}"
DETACH="${CONNECTOR_DEPLOY_DETACH-systemd-run}"
HEALTH_URL="${CONNECTOR_DEPLOY_HEALTH_URL:-http://127.0.0.1:8787/v1/connector/hello}"
HEALTH_TRIES="${CONNECTOR_DEPLOY_HEALTH_TRIES:-30}"
LOCK_WAIT="${CONNECTOR_DEPLOY_LOCK_WAIT:-120}"
NODE="${CONNECTOR_DEPLOY_NODE:-/opt/apimes-connector/node}"
if [[ -d "$NODE" ]]; then NODE="$NODE/bin/node"; fi
UNIT=apimes-connector
NODE_MAJOR=24
MAX_BYTES=$((200 * 1024 * 1024))
MAX_UNPACKED_KB=$((600 * 1024))
STATE="$ROOT/deploy-state"
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/$(basename "${BASH_SOURCE[0]}")"
RUNBOOK="the 按备份恢复 runbook in connector-owner-todo.md"

log() { printf '[connector-deploy] %s\n' "$*"; }
die() { printf '[connector-deploy] ERROR: %s\n' "$1" >&2; exit "${2:-1}"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
stamp() { date -u +%Y%m%dT%H%M%SZ; }
file_owner() { stat -c %U "$1" 2>/dev/null || stat -f %Su "$1"; }
file_id() { stat -c %d:%i "$1" 2>/dev/null || stat -f %d:%i "$1"; }
require_root() {
  [[ $EUID -eq 0 || "${CONNECTOR_DEPLOY_ALLOW_NONROOT:-}" == 1 ]] || die "must run as root through sudo" 2
}
unit_prop() { "$SYSTEMCTL" show -p "$1" --value "$UNIT"; }
real_dir() { (cd "$ROOT/$1" 2>/dev/null && pwd -P); }
# Swap a symlink by rename so readers never see it missing.
swap_link() {
  ln -sfn "$1" "$ROOT/current.next"
  if mv --version >/dev/null 2>&1; then mv -T "$ROOT/current.next" "$ROOT/current"; else mv -h "$ROOT/current.next" "$ROOT/current"; fi
}

STAGING=""
LOCK_DIR=""
cleanup() {
  if [[ -n "$STAGING" ]]; then rm -rf "$STAGING"; fi
  if [[ -n "$LOCK_DIR" ]]; then rmdir "$LOCK_DIR" 2>/dev/null || true; fi
}
trap cleanup EXIT

# flock releases with the process, so a killed deploy never leaves a stale lock on Linux.
lock() {
  if command -v flock >/dev/null; then
    exec 9>"$ROOT/.deploy.lock"
    if [[ "${1:-}" == now ]]; then
      flock -n 9 || die "another deploy is running (holds $ROOT/.deploy.lock)" 2
    else
      flock -w "$LOCK_WAIT" 9 || die "another deploy is running (holds $ROOT/.deploy.lock)" 2
    fi
  else
    mkdir "$ROOT/.deploy-lock" 2>/dev/null || die "another deploy holds $ROOT/.deploy-lock" 2
    LOCK_DIR="$ROOT/.deploy-lock"
  fi
}
unlock() {
  if [[ -n "$LOCK_DIR" ]]; then rmdir "$LOCK_DIR"; LOCK_DIR=""; else exec 9>&-; fi
}

state_get() { sed -n "s/^$1=//p" "$STATE" | tail -1; }
# Rewrites the state file atomically: state_put key=value ...
state_put() {
  local all="$STATE.all" tmp="$STATE.tmp" kv key
  { if [[ -f "$STATE" ]]; then cat "$STATE"; fi; for kv in "$@"; do printf '%s\n' "$kv"; done; } >"$all"
  : >"$tmp"
  for key in id mode commit schema release previous db db_id pre_version backup phase reason; do
    if grep -q "^$key=" "$all"; then grep "^$key=" "$all" | tail -1 >>"$tmp"; fi
  done
  rm -f "$all"
  chmod 600 "$tmp"
  mv "$tmp" "$STATE"
}

PYDB="$(cat <<'PY'
import os, sqlite3, sys
op, path = sys.argv[1], sys.argv[2]
# Read-write handle used only for reads: a read-only one cannot open a cleanly closed WAL database.
def ro(p):
    if not os.path.isfile(p):
        sys.exit("no database at " + p)
    return sqlite3.connect(p)
if op == "roversion":
    # Preflight only. The live files are opened read-only by the OS and copied into a private
    # directory; SQLite runs on the copy, so it can never write the database, -wal or -shm.
    import shutil, tempfile
    if not os.path.isfile(path):
        sys.exit("no database at " + path)
    tmp = tempfile.mkdtemp(prefix="connector-preflight-")
    try:
        copy = os.path.join(tmp, "db.sqlite")
        for ext in ("", "-wal"):
            if os.path.exists(path + ext):
                with open(path + ext, "rb") as src, open(copy + ext, "wb") as dst:
                    shutil.copyfileobj(src, dst)
        print(sqlite3.connect(copy).execute("PRAGMA user_version").fetchone()[0])
    finally:
        shutil.rmtree(tmp)
elif op == "version":
    print(ro(path).execute("PRAGMA user_version").fetchone()[0])
elif op == "integrity":
    print(";".join(r[0] for r in ro(path).execute("PRAGMA integrity_check")))
elif op == "summary":
    db = ro(path)
    hosts, deliveries = db.execute("SELECT (SELECT count(*) FROM hosts), (SELECT count(*) FROM deliveries)").fetchone()
    print("%d/%d" % (hosts, deliveries))
    for state, n, low in db.execute("SELECT state, count(*), min(expires) FROM deliveries GROUP BY state ORDER BY state"):
        print("%s:%d:%s" % (state, n, low))
elif op == "backup":
    if os.path.exists(sys.argv[3]):
        sys.exit("backup target exists")
    os.umask(0o077)
    src = ro(path)
    dst = sqlite3.connect(sys.argv[3])
    src.backup(dst)
    if dst.execute("PRAGMA journal_mode=DELETE").fetchone()[0] != "delete":
        sys.exit("backup copy did not leave WAL mode")
    dst.close()
    src.close()
    # The copy is a standalone rollback-journal file; drop the WAL index the backup created.
    for ext in ("-wal", "-shm"):
        if os.path.exists(sys.argv[3] + ext):
            os.remove(sys.argv[3] + ext)
else:
    sys.exit("unknown op")
PY
)"

DB=""
db_owner=""
# Runs as the database owner, so root never leaves root-owned -wal/-shm files the service cannot open.
db() {
  if [[ $EUID -eq 0 && -n "$db_owner" && "$db_owner" != root ]]; then
    runuser -u "$db_owner" -- python3 -I -c "$PYDB" "$@"
  else
    python3 -I -c "$PYDB" "$@"
  fi
}
db_version() {
  local v
  [[ -f "$DB" ]] || return 1
  v="$(db version "$DB")" || return 1
  [[ "$v" =~ ^[0-9]+$ ]] || return 1
  printf '%s' "$v"
}

# The database path the unit really uses: inline Environment=, then EnvironmentFile= (systemd's precedence).
unit_db_path() {
  local path="" word file rest line
  for word in $(unit_prop Environment); do
    if [[ "$word" == CONNECTOR_DATABASE=* ]]; then path="${word#*=}"; fi
  done
  while read -r file rest; do
    file="${file#-}"
    [[ -n "$file" && -r "$file" ]] || continue
    line="$(grep -E '^[[:space:]]*(export[[:space:]]+)?CONNECTOR_DATABASE=' "$file" | tail -1 || true)"
    if [[ -n "$line" ]]; then path="${line#*=}"; fi
  done <<<"$(unit_prop EnvironmentFiles)"
  path="${path%\"}" path="${path#\"}" path="${path%\'}" path="${path#\'}"
  printf '%s' "$path"
}

# The unit must run Node 24 from $ROOT/current so the symlink swap is what changes the release.
check_unit() {
  local exec node major
  exec="$(unit_prop ExecStart)"
  [[ "$exec" == *"$ROOT/current/dist/main.js"* ]] || die "$UNIT ExecStart does not run $ROOT/current/dist/main.js" 2
  [[ "$(unit_prop WorkingDirectory)" == "$ROOT/current" ]] || die "$UNIT WorkingDirectory is not $ROOT/current" 2
  node="$(sed -n 's/.*path=\([^ ;]*\).*/\1/p' <<<"$exec")"
  [[ "$node" == "$NODE" && -x "$NODE" ]] || die "$UNIT ExecStart must use $NODE" 2
  major="$("$NODE" -p 'process.versions.node.split(".")[0]')"
  [[ "$major" == "$NODE_MAJOR" ]] || die "$UNIT runs node $major; connector needs $NODE_MAJOR" 2
  DB="$(unit_db_path)"
  [[ "$DB" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "$UNIT has no usable CONNECTOR_DATABASE" 2
}

pid_cwd() {
  if [[ -e "/proc/$1/cwd" ]]; then readlink "/proc/$1/cwd"; else lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; fi
}

# Stopped only when both queries succeed, ActiveState is inactive or failed, and MainPID is 0.
# activating/deactivating, other states or a failed query never count as stopped.
unit_state() {
  local state pid
  state="$("$SYSTEMCTL" show -p ActiveState --value "$UNIT" 2>/dev/null)" || { echo unknown; return; }
  pid="$("$SYSTEMCTL" show -p MainPID --value "$UNIT" 2>/dev/null)" || { echo unknown; return; }
  case "$state" in
    inactive | failed) if [[ "$pid" == 0 ]]; then echo stopped; else echo "$state-with-pid-$pid"; fi ;;
    active) echo active ;;
    [a-z]*) echo "$state" ;;
    *) echo unknown ;;
  esac
}
stopped() { [[ "$(unit_state)" == stopped ]]; }

stop_confirmed() {
  local i
  "$SYSTEMCTL" stop "$UNIT" || return 1
  for ((i = 0; i < 40; i++)); do
    if stopped; then return 0; fi
    sleep 0.5
  done
  return 1
}

# Start release $1 and accept it only if the unit's main process runs from it, answers an
# unauthenticated hello with 401, stays up, and the database is at user_version $2.
start_verified() {
  local want i pid code v
  want="$(real_dir "$1")" || return 1
  "$SYSTEMCTL" start "$UNIT" || { log "systemctl start failed"; return 1; }
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    pid="$(unit_prop MainPID)"
    if [[ "$pid" =~ ^[1-9][0-9]*$ && "$(pid_cwd "$pid")" == "$want" ]] && "$SYSTEMCTL" is-active --quiet "$UNIT"; then
      code="$(curl -s -o /dev/null -m 3 -w '%{http_code}' "$HEALTH_URL" || true)"
      if [[ "$code" == 401 ]]; then
        sleep 2
        if [[ "$(unit_prop MainPID)" == "$pid" ]] && "$SYSTEMCTL" is-active --quiet "$UNIT"; then
          v="$(db_version)" || { log "cannot read user_version after start"; return 1; }
          [[ "$v" == "$2" ]] || { log "user_version is $v, expected $2"; return 1; }
          log "health ok: main process runs $1, HTTP 401, user_version $v"
          return 0
        fi
      fi
    fi
    sleep 1
  done
  log "no healthy $UNIT process from $1"
  return 1
}

service_status() {
  local st
  st="$(unit_state)"
  case "$st" in
    stopped) echo "stopped (confirmed: inactive, MainPID 0)" ;;
    active) echo "still active" ;;
    unknown) echo "in an unknown state (status query failed)" ;;
    *) echo "not confirmed stopped (state $st)" ;;
  esac
}

block() {
  state_put phase=blocked "reason=$1"
  {
    printf '[connector-deploy] BLOCKED: %s\n' "$1"
    printf '  %s is %s. current -> %s; previous release %s\n' "$UNIT" "$(service_status)" "$(readlink "$ROOT/current" 2>/dev/null || echo none)" "$(state_get previous)"
    printf '  user_version before deploy %s\n' "$(state_get pre_version)"
    if [[ -n "$(state_get backup)" ]]; then
      printf '  pre-deploy backup %s. Follow %s, then delete %s before the next deploy.\n' "$(state_get backup)" "$RUNBOOK" "$STATE"
    else
      printf '  no pre-deploy backup was taken. Check the database file and mount first (中断与恢复 in connector-owner-todo.md), then delete %s.\n' "$STATE"
    fi
  } >&2
  exit 3
}

# The unit must still point at the recorded database file, unchanged in identity and version, before
# anything starts on it; a lost mount would otherwise let the service create an empty database.
db_unchanged() {
  local want=$1 v
  check_unit
  [[ "$DB" == "$(state_get db)" ]] || { log "unit database path changed"; return 1; }
  [[ -f "$DB" && "$(file_id "$DB")" == "$(state_get db_id)" ]] || { log "database file missing or replaced"; return 1; }
  db_owner="$(file_owner "$DB")"
  v="$(db_version)" || { log "cannot read user_version"; return 1; }
  [[ "$v" == "$want" ]] || { log "user_version is $v, expected $want"; return 1; }
}

# Bring the previous release back on the untouched database, or block with the service stopped.
resume_previous() {
  local previous pre
  previous="$(state_get previous)"
  pre="$(state_get pre_version)"
  stop_confirmed || block "could not confirm $UNIT stopped"
  db_unchanged "$pre" || block "database not provably unchanged; not starting anything on it"
  [[ -n "$previous" && -f "$ROOT/$previous/dist/main.js" ]] || block "previous release $previous missing"
  if [[ "$(readlink "$ROOT/current")" != "$previous" ]]; then swap_link "$previous"; fi
  if start_verified "$previous" "$pre"; then
    log "previous release $previous running (user_version $pre)"
    return 0
  fi
  stop_confirmed || true
  block "previous release $previous is unhealthy"
}

recover() {
  local release
  [[ -f "$STATE" ]] || { log "no unfinished deploy"; return 0; }
  case "$(state_get phase)" in
    staged)
      release="$(state_get release)"
      log "discarding staged deploy $(state_get id); the service was not touched ($(service_status))"
      if [[ "$release" =~ ^releases/connector-[0-9a-f]{40}-[0-9TZ]+-[0-9]+$ ]]; then rm -rf "${ROOT:?}/$release"; fi
      rm -f "$STATE"
      ;;
    stopping | switching)
      [[ "$(state_get mode)" == deploy ]] || block "interrupted first install; follow the first-install failure steps"
      log "deploy $(state_get id) was interrupted in phase $(state_get phase); restarting the previous release only if safe"
      resume_previous
      rm -f "$STATE"
      ;;
    *) die "previous deploy is blocked ($(state_get reason)); follow $RUNBOOK and delete $STATE" 3 ;;
  esac
}

state_gate() {
  [[ -f "$STATE" ]] || return 0
  if [[ "$(state_get phase)" == blocked ]]; then die "deploy blocked ($(state_get reason)); follow $RUNBOOK and delete $STATE" 3; fi
  die "unfinished deploy $(state_get id) in phase $(state_get phase); run the workflow with action=recover" 4
}

check_tools() {
  local tool
  for tool in python3 curl tar; do command -v "$tool" >/dev/null || die "$tool not installed" 2; done
  if [[ $EUID -eq 0 ]]; then command -v runuser >/dev/null || die "runuser not installed" 2; fi
  if [[ "$DETACH" == systemd-run ]]; then command -v systemd-run >/dev/null || die "systemd-run not installed" 2; fi
  python3 -I -c 'import sqlite3' 2>/dev/null || die "python3 has no sqlite3 module" 2
}

# Read-only: proves the SSH key, forced command and sudo reach root, and that a deploy of this mode can start.
preflight() {
  local mode=$1 previous v svc dbdir size_kb need_kb free_kb dir activity
  require_root
  check_tools
  log "access ok: uid $EUID"
  [[ -d "$ROOT/releases" ]] || die "$ROOT/releases missing" 2
  state_gate
  check_unit
  svc="$(unit_prop User)"
  [[ -n "$svc" && "$svc" != root ]] || die "$UNIT must run as a dedicated non-root User" 2
  dbdir="$(dirname "$DB")"
  [[ -d "$dbdir" && "$(file_owner "$dbdir")" == "$svc" ]] || die "database directory must exist and belong to $svc" 2
  log "unit ok: $NODE (node $NODE_MAJOR) runs $ROOT/current/dist/main.js as $svc"
  size_kb=0
  if [[ "$mode" == deploy ]]; then
    [[ -f "$DB" ]] || die "upgrade needs the existing database at the unit's CONNECTOR_DATABASE" 2
    [[ "$(file_owner "$DB")" == "$svc" ]] || die "database must belong to $svc" 2
    previous="$(readlink "$ROOT/current" 2>/dev/null || true)"
    [[ -n "$previous" && -f "$ROOT/$previous/dist/main.js" ]] || die "upgrade needs $ROOT/current pointing at a release" 2
    db_owner="$svc"
    activity="$(unit_state)"
    v="$(python3 -I -c "$PYDB" roversion "$DB")" || die "cannot read user_version from a private copy" 2
    size_kb="$(du -sk "$DB" | cut -f1)"
    log "upgrade ok: current -> $previous, service $activity, database user_version $v"
  else
    [[ ! -e "$ROOT/current" && ! -L "$ROOT/current" && ! -e "$DB" ]] || die "install needs a host with no current release and no database" 2
    log "first install ok: no current release, no database"
  fi
  # Backup plus restore drill beside the database, the final copy in the backup directory, and the unpacked release.
  for dir in "$dbdir:$((2 * size_kb + 65536))" "$BACKUPS:$((size_kb + 65536))" "$ROOT:$((MAX_UNPACKED_KB + 204800))"; do
    need_kb="${dir##*:}" dir="${dir%:*}"
    while [[ ! -d "$dir" ]]; do dir="$(dirname "$dir")"; done
    free_kb="$(df -Pk "$dir" | awk 'NR==2 {print $4}')"
    ((free_kb >= need_kb)) || die "$dir has ${free_kb} KiB free, needs ${need_kb} KiB" 2
  done
  log "preflight passed; nothing was changed"
}

stage() {
  local mode=$1 commit=$2 expected=$3 entries actual top pkg pkg_real schema release id previous="" pre=0 f n_sums n_files stager="" db_id=""
  require_root
  check_tools
  mkdir -p "$ROOT/releases" "$ROOT/deploy-logs"
  lock
  state_gate
  check_unit
  if [[ "$mode" == deploy ]]; then
    [[ -f "$DB" ]] || die "upgrade needs the existing database $DB; use install only for a first install" 2
    previous="$(readlink "$ROOT/current" 2>/dev/null || true)"
    [[ -n "$previous" && -f "$ROOT/$previous/dist/main.js" ]] || die "upgrade needs $ROOT/current pointing at a release; adopt the running version first" 2
    db_owner="$(file_owner "$DB")"
    pre="$(db_version)" || die "cannot read user_version of $DB" 2
    db_id="$(file_id "$DB")"
  else
    [[ ! -e "$ROOT/current" && ! -L "$ROOT/current" ]] || die "install refuses: $ROOT/current already exists" 2
    [[ ! -e "$DB" ]] || die "install refuses: $DB already exists; use deploy" 2
  fi

  STAGING="$(mktemp -d "$ROOT/releases/.incoming.XXXXXX")"
  head -c $((MAX_BYTES + 1)) >"$STAGING/artifact.tgz"
  (($(wc -c <"$STAGING/artifact.tgz") <= MAX_BYTES)) || die "artifact larger than $MAX_BYTES bytes"
  actual="$(sha256 "$STAGING/artifact.tgz" | cut -d' ' -f1)"
  [[ "$actual" == "$expected" ]] || die "artifact sha256 $actual does not match expected $expected"
  log "artifact sha256 verified: $actual"

  top="connector-$commit"
  entries="$(tar -tvzf "$STAGING/artifact.tgz")"
  [[ -z "$(grep -v '^[-dl]' <<<"$entries" || true)" ]] || die "artifact has entries that are not files, directories or symlinks"
  [[ -z "$(grep -F ' link to ' <<<"$entries" || true)" ]] || die "artifact has hard links"
  entries="$(tar -tzf "$STAGING/artifact.tgz")"
  [[ -z "$(grep -Ev "^$top(/|$)" <<<"$entries" || true)" ]] || die "artifact has entries outside $top/"
  if grep -Eq '(^|/)\.\.(/|$)' <<<"$entries"; then die "artifact has .. entries"; fi
  # Unpack as the unprivileged SSH user; root takes ownership only after every check passes.
  if [[ $EUID -eq 0 && -n "${SUDO_USER:-}" && "$SUDO_USER" != root ]]; then stager="$SUDO_USER"; chown "$stager" "$STAGING"; fi
  if [[ -n "$stager" ]]; then
    runuser -u "$stager" -- tar -xzf "$STAGING/artifact.tgz" -C "$STAGING" --no-same-owner --no-same-permissions
  else
    tar -xzf "$STAGING/artifact.tgz" -C "$STAGING" --no-same-owner
  fi
  pkg="$STAGING/$top"
  pkg_real="$(cd "$pkg" && pwd -P)"
  (($(du -sk "$pkg" | cut -f1) <= MAX_UNPACKED_KB)) || die "unpacked artifact larger than $MAX_UNPACKED_KB KiB"
  [[ -z "$(find "$pkg" ! -type f ! -type d ! -type l)" ]] || die "artifact unpacked special files"
  while IFS= read -r f; do
    [[ "$(readlink -f "$f" || true)" == "$pkg_real"/* ]] || die "symlink ${f#"$pkg"/} points outside the package"
  done < <(find "$pkg" -type l)
  grep -qx "commit=$commit" "$pkg/DEPLOY-MANIFEST" || die "manifest commit does not match $commit"
  [[ -z "$(cut -c67- "$pkg/SHA256SUMS" | grep -Ev '^\./[A-Za-z0-9@._+=/-]+$' || true)" ]] || die "SHA256SUMS has unexpected paths"
  if grep -q '/\.\./' "$pkg/SHA256SUMS"; then die "SHA256SUMS has .. paths"; fi
  n_sums="$(wc -l <"$pkg/SHA256SUMS")"
  n_files="$(find "$pkg" -type f ! -path "$pkg/SHA256SUMS" | wc -l)"
  ((n_sums == n_files)) || die "SHA256SUMS lists $n_sums files but the package has $n_files"
  if command -v sha256sum >/dev/null; then
    (cd "$pkg" && sha256sum --quiet --strict -c SHA256SUMS) || die "file checksums do not match SHA256SUMS"
  else
    (cd "$pkg" && shasum -a 256 --quiet -c SHA256SUMS) || die "file checksums do not match SHA256SUMS"
  fi
  schema="$(sed -n 's/^schema_version=//p' "$pkg/DEPLOY-MANIFEST")"
  [[ "$schema" =~ ^[0-9]+$ ]] || die "manifest has no schema_version"
  ((pre <= schema)) || die "database user_version $pre is newer than this build ($schema); refusing to downgrade" 2
  log "commit $commit verified (schema_version $schema; database user_version $pre)"

  id="$(stamp)-$$"
  release="releases/$top-$id"
  mv "$pkg" "$ROOT/$release"
  if [[ $EUID -eq 0 ]]; then chown -R root:root "$ROOT/$release"; fi
  chmod -R a+rX,go-w "$ROOT/$release"
  rm -f "$STATE"
  state_put "id=$id" "mode=$mode" "commit=$commit" "schema=$schema" "release=$release" "previous=$previous" "db=$DB" "db_id=$db_id" "pre_version=$pre" phase=staged
  rm -rf "$STAGING"
  STAGING=""
  unlock

  # The switch runs as its own transient unit so a dropped SSH session cannot leave it half done.
  local logf="$ROOT/deploy-logs/$id.log" rc=0
  if [[ "$DETACH" == systemd-run ]]; then
    systemd-run --unit="apimes-connector-deploy-$id" --collect --wait --quiet "$SELF" switch "$id" || rc=$?
    cat "$logf" 2>/dev/null || true
  else
    env -u SSH_ORIGINAL_COMMAND "$SELF" switch "$id" || rc=$?
  fi
  exit "$rc"
}

# Every step returns explicitly: callers test this function, which turns off errexit inside it.
backup_db() {
  local pre=$1 work backup drill sum1 sum2
  install -d -m 700 "$BACKUPS" || return 1
  # Staged beside the database because the service account cannot enter the root-only backup directory.
  work="$(dirname "$DB")/.deploy-backup"
  rm -rf "$work" && install -d -m 700 "$work" || return 1
  if [[ $EUID -eq 0 ]]; then chown "$db_owner" "$work" || return 1; fi
  backup="$work/connector-$(stamp)-pre-$(state_get commit | cut -c1-12).sqlite"
  db backup "$DB" "$backup" || { log "backup failed"; return 1; }
  [[ "$(db integrity "$backup")" == ok ]] || { log "backup integrity_check failed"; return 1; }
  [[ "$(db version "$backup")" == "$pre" ]] || { log "backup user_version differs from database"; return 1; }
  drill="$work/restore-drill.sqlite"
  db backup "$backup" "$drill" || { log "restore drill failed"; return 1; }
  [[ "$(db integrity "$drill")" == ok ]] || { log "restore drill integrity_check failed"; return 1; }
  [[ "$(db version "$drill")" == "$pre" ]] || { log "restore drill user_version differs"; return 1; }
  sum1="$(db summary "$backup")" || { log "backup has no readable hosts/deliveries tables"; return 1; }
  sum2="$(db summary "$drill")" || { log "restore drill has no readable hosts/deliveries tables"; return 1; }
  [[ "$sum1" =~ ^[0-9]+/[0-9]+ && "$sum1" == "$sum2" ]] || { log "restore drill rows differ from backup"; return 1; }
  rm -f "$drill" || return 1
  # Root-owned final copy, out of the service account's reach.
  mv "$backup" "$BACKUPS/" || return 1
  backup="$BACKUPS/$(basename "$backup")"
  if [[ $EUID -eq 0 ]]; then chown root:root "$backup" || return 1; fi
  chmod 600 "$backup" || return 1
  rmdir "$work" || return 1
  log "backup $backup verified: integrity ok, user_version $pre, hosts/deliveries ${sum1%%$'\n'*}, restore drill ok"
  BACKUP_PATH="$backup"
}

switch() {
  local id=$1 mode release previous schema commit pre logf="$ROOT/deploy-logs/$1.log"
  exec > >(tee -a "$logf") 2>&1
  lock
  [[ -f "$STATE" && "$(state_get id)" == "$id" && "$(state_get phase)" == staged ]] || die "deploy $id is no longer staged"
  mode="$(state_get mode)" release="$(state_get release)" previous="$(state_get previous)"
  schema="$(state_get schema)" commit="$(state_get commit)"
  check_unit
  [[ "$DB" == "$(state_get db)" ]] || { rm -f "$STATE"; die "unit database path changed since staging; nothing switched"; }

  if [[ "$mode" == install ]]; then
    [[ ! -e "$ROOT/current" && ! -L "$ROOT/current" && ! -e "$DB" ]] || { rm -f "$STATE"; die "host no longer empty; nothing switched"; }
    db_owner="$(file_owner "$(dirname "$DB")")"
    state_put phase=switching pre_version=0
    swap_link "$release"
    log "current -> $release (first install)"
    if start_verified "$release" "$schema"; then rm -f "$STATE"; log "installed $commit"; exit 0; fi
    stop_confirmed || true
    block "first install of $release failed its health check; follow the first-install failure steps"
  fi

  [[ "$(readlink "$ROOT/current")" == "$previous" ]] || { rm -f "$STATE"; die "current changed since staging; nothing switched"; }
  [[ -f "$DB" && "$(file_id "$DB")" == "$(state_get db_id)" ]] || { rm -f "$STATE"; die "database replaced since staging; nothing switched"; }
  db_owner="$(file_owner "$DB")"
  # The staged user_version stays the baseline for every later check and for rollback.
  pre="$(state_get pre_version)"
  state_put phase=stopping
  stop_confirmed || block "could not confirm $UNIT stopped"
  db_unchanged "$pre" || block "database changed between staging and stop; not starting anything on it"
  BACKUP_PATH=""
  if backup_db "$pre"; then
    db_unchanged "$pre" || block "database changed during backup; not starting anything on it"
    state_put phase=switching "backup=$BACKUP_PATH"
    if ((pre < schema)); then log "this release migrates user_version $pre -> $schema; rollback is blocked once it does"; fi
    swap_link "$release"
    log "current -> $release (previous: $previous)"
    if start_verified "$release" "$schema"; then
      rm -f "$STATE"
      log "deployed $commit; user_version $pre -> $schema; backup $BACKUP_PATH"
      exit 0
    fi
    log "health check failed for $release"
    resume_previous
    rm -f "$STATE"
    die "rolled back to $previous; $release kept for inspection" 1
  fi
  resume_previous
  rm -f "$STATE"
  die "pre-deploy backup failed; nothing switched, $previous running again" 1
}

read -r -a argv <<<"${SSH_ORIGINAL_COMMAND-$*}"
case "${argv[0]:-}" in
  version)
    [[ ${#argv[@]} -eq 1 ]] || die "usage: version" 2
    sha256 "$SELF" | cut -d' ' -f1
    ;;
  preflight)
    [[ ${#argv[@]} -eq 2 && ( "${argv[1]}" == deploy || "${argv[1]}" == install ) ]] || die "usage: preflight deploy|install" 2
    preflight "${argv[1]}"
    ;;
  recover)
    [[ ${#argv[@]} -eq 1 ]] || die "usage: recover" 2
    require_root
    lock now
    recover
    ;;
  deploy | install)
    [[ ${#argv[@]} -eq 3 && "${argv[1]}" =~ ^[0-9a-f]{40}$ && "${argv[2]}" =~ ^[0-9a-f]{64}$ ]] ||
      die "usage: deploy|install <40-hex commit> <64-hex sha256>" 2
    stage "${argv[0]}" "${argv[1]}" "${argv[2]}"
    ;;
  switch)
    # Reached only from stage(); over SSH, SSH_ORIGINAL_COMMAND is set and cannot select it.
    [[ -z "${SSH_ORIGINAL_COMMAND+x}" && ${#argv[@]} -eq 2 && "${argv[1]}" =~ ^[0-9TZ]+-[0-9]+$ ]] ||
      die "usage: version | preflight deploy|install | recover | deploy|install <commit> <sha256>" 2
    switch "${argv[1]}"
    ;;
  *) die "usage: version | preflight deploy|install | recover | deploy|install <commit> <sha256>" 2 ;;
esac
