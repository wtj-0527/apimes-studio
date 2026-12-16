#!/usr/bin/env bash
# Runs on the connector host as the SSH forced command (see connector-owner-todo.md, 自动部署).
#   version                          print this script's SHA-256
#   deploy <commit> <sha256> < tgz   verify, back up the database, switch releases, restart, health check
# Never reads or prints /etc/apimes-connector; systemd loads it.
set -euo pipefail
set +x
umask 022

ROOT="${CONNECTOR_DEPLOY_ROOT:-/opt/apimes-connector}"
DB="${CONNECTOR_DEPLOY_DB:-/var/lib/apimes-connector/outbox.sqlite}"
BACKUPS="${CONNECTOR_DEPLOY_BACKUPS:-/var/backups/apimes-connector}"
SYSTEMCTL="${CONNECTOR_DEPLOY_SYSTEMCTL:-systemctl}"
HEALTH_URL="${CONNECTOR_DEPLOY_HEALTH_URL:-http://127.0.0.1:8787/v1/connector/hello}"
HEALTH_TRIES="${CONNECTOR_DEPLOY_HEALTH_TRIES:-30}"
NODE_BIN="${CONNECTOR_DEPLOY_NODE:-node}"
UNIT=apimes-connector
MAX_BYTES=$((200 * 1024 * 1024))

log() { printf '[connector-deploy] %s\n' "$*"; }
die() { printf '[connector-deploy] ERROR: %s\n' "$1" >&2; exit "${2:-1}"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
stamp() { date -u +%Y%m%dT%H%M%SZ; }
file_owner() { stat -c %U "$1" 2>/dev/null || stat -f %Su "$1"; }
# Swap a symlink by rename so readers never see it missing.
swap_link() {
  ln -sfn "$1" "$ROOT/current.next"
  if mv --version >/dev/null 2>&1; then mv -T "$ROOT/current.next" "$ROOT/current"; else mv -h "$ROOT/current.next" "$ROOT/current"; fi
}

db_owner=""
# sqlite3 as the database owner, so root never leaves root-owned -wal/-shm files the service cannot open.
sq() {
  if [[ $EUID -eq 0 && -n "$db_owner" && "$db_owner" != root ]]; then
    runuser -u "$db_owner" -- sqlite3 -batch -bail "$@"
  else
    sqlite3 -batch -bail "$@"
  fi
}

healthy() {
  local i code
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    if "$SYSTEMCTL" is-active --quiet "$UNIT"; then
      code="$(curl -s -o /dev/null -m 3 -w '%{http_code}' "$HEALTH_URL" || true)"
      if [[ "$code" =~ ^[234][0-9][0-9]$ ]]; then
        sleep 2
        "$SYSTEMCTL" is-active --quiet "$UNIT" && { log "health ok (HTTP $code)"; return 0; }
      fi
    fi
    sleep 1
  done
  return 1
}

read -r -a argv <<<"${SSH_ORIGINAL_COMMAND-$*}"
case "${argv[0]:-}" in
  version)
    sha256 "${BASH_SOURCE[0]}" | cut -d' ' -f1
    exit 0
    ;;
  deploy) ;;
  *) die "usage: version | deploy <commit> <sha256>" 2 ;;
esac
[[ ${#argv[@]} -eq 3 && "${argv[1]}" =~ ^[0-9a-f]{40}$ && "${argv[2]}" =~ ^[0-9a-f]{64}$ ]] ||
  die "usage: deploy <40-hex commit> <64-hex sha256>" 2
commit="${argv[1]}"
expected="${argv[2]}"

for tool in sqlite3 curl tar "$NODE_BIN"; do command -v "$tool" >/dev/null || die "$tool not installed" 2; done
node_major="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
((node_major >= 24)) || die "node $node_major on host; connector needs >= 24" 2

mkdir -p "$ROOT/releases"
mkdir "$ROOT/.deploy-lock" 2>/dev/null || die "another deploy holds $ROOT/.deploy-lock (remove it only if no deploy is running)" 2
staging="$(mktemp -d "$ROOT/releases/.incoming.XXXXXX")"
drill=""
trap 'rm -rf "$staging" ${drill:+"$drill"}; rmdir "$ROOT/.deploy-lock"' EXIT

# 1. Artifact: receive, verify digest, commit and per-file sums.
head -c $((MAX_BYTES + 1)) >"$staging/artifact.tgz"
(($(wc -c <"$staging/artifact.tgz") <= MAX_BYTES)) || die "artifact larger than $MAX_BYTES bytes"
actual="$(sha256 "$staging/artifact.tgz" | cut -d' ' -f1)"
[[ "$actual" == "$expected" ]] || die "artifact sha256 $actual does not match expected $expected"
log "artifact sha256 verified: $actual"
top="connector-$commit"
entries="$(tar -tzf "$staging/artifact.tgz")"
if [[ -n "$(grep -Ev "^$top(/|$)" <<<"$entries" || true)" ]]; then die "artifact has entries outside $top/"; fi
if grep -Eq '(^|/)\.\.(/|$)' <<<"$entries"; then die "artifact has .. entries"; fi
tar -xzf "$staging/artifact.tgz" -C "$staging" --no-same-owner
pkg="$staging/$top"
grep -qx "commit=$commit" "$pkg/DEPLOY-MANIFEST" || die "manifest commit does not match $commit"
if command -v sha256sum >/dev/null; then
  (cd "$pkg" && sha256sum --quiet -c SHA256SUMS) || die "file checksums do not match SHA256SUMS"
else
  (cd "$pkg" && shasum -a 256 --quiet -c SHA256SUMS) || die "file checksums do not match SHA256SUMS"
fi
schema="$(sed -n 's/^schema_version=//p' "$pkg/DEPLOY-MANIFEST")"
[[ "$schema" =~ ^[0-9]+$ ]] || die "manifest has no schema_version"
log "commit $commit verified (schema_version $schema)"

# 2. Database: online backup, integrity, user_version, restore drill in an isolated directory.
pre_version=0
backup=""
if [[ -f "$DB" ]]; then
  db_owner="$(file_owner "$DB")"
  if [[ $EUID -eq 0 ]]; then install -d -m 700 -o "$db_owner" -g "$db_owner" "$BACKUPS"; else mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS"; fi
  pre_version="$(sq "$DB" 'PRAGMA user_version;')"
  ((pre_version <= schema)) || die "database user_version $pre_version is newer than this build ($schema); refusing to downgrade" 2
  backup="$BACKUPS/connector-$(stamp)-pre-${commit:0:12}.sqlite"
  (umask 077 && sq "$DB" ".backup '$backup'")
  [[ "$(sq "$backup" 'PRAGMA integrity_check;')" == ok ]] || die "backup integrity_check failed: $backup"
  [[ "$(sq "$backup" 'PRAGMA user_version;')" == "$pre_version" ]] || die "backup user_version differs from live database"
  drill="$(mktemp -d "$BACKUPS/restore-drill.XXXXXX")"
  [[ $EUID -eq 0 ]] && chown "$db_owner" "$drill"
  sq "$drill/outbox.sqlite" ".restore '$backup'"
  [[ "$(sq "$drill/outbox.sqlite" 'PRAGMA integrity_check;')" == ok ]] || die "restore drill integrity_check failed"
  [[ "$(sq "$drill/outbox.sqlite" 'PRAGMA user_version;')" == "$pre_version" ]] || die "restore drill user_version differs"
  counts="SELECT (SELECT count(*) FROM hosts)||'/'||(SELECT count(*) FROM deliveries);"
  [[ "$(sq "$drill/outbox.sqlite" "$counts")" == "$(sq "$backup" "$counts")" ]] || die "restore drill row counts differ"
  rm -rf "$drill"
  drill=""
  log "backup $backup verified: integrity ok, user_version $pre_version, restore drill ok"
  ((pre_version < schema)) && log "this release migrates user_version $pre_version -> $schema; automatic rollback is disabled once it starts"
else
  log "no database at $DB yet; first start creates it"
fi

# 3. Switch: new release directory, atomic symlink swap, restart, health check.
release="releases/$top-$(stamp)"
mv "$pkg" "$ROOT/$release"
if [[ $EUID -eq 0 ]]; then chown -R root:root "$ROOT/$release"; fi
chmod -R a+rX,go-w "$ROOT/$release"
previous="$(readlink "$ROOT/current" 2>/dev/null || true)"
swap_link "$release"
log "current -> $release (previous: ${previous:-none})"
"$SYSTEMCTL" restart "$UNIT" || true
if healthy; then
  post_version="$(if [[ -f "$DB" ]]; then sq "$DB" 'PRAGMA user_version;'; else echo 0; fi)"
  log "deployed $commit; user_version $pre_version -> $post_version; backup ${backup:-none}"
  exit 0
fi

# 4. Failure: roll back only while the database is still readable by the previous release.
log "health check failed for $release"
post_version="$(if [[ -f "$DB" ]]; then sq "$DB" 'PRAGMA user_version;'; else echo 0; fi)"
if ((post_version > pre_version)); then
  "$SYSTEMCTL" stop "$UNIT" || true
  printf '[connector-deploy] ROLLBACK BLOCKED: user_version moved %s -> %s; the previous release refuses this database.\n' "$pre_version" "$post_version" >&2
  printf '[connector-deploy] %s is stopped and current still points at %s. Restore by hand:\n' "$UNIT" "$release" >&2
  if [[ -n "$backup" ]]; then
    printf '  systemctl stop %s; sqlite3 %s ".restore %s" as the database owner; rm -f %s-wal %s-shm\n' "$UNIT" "$DB" "$backup" "$DB" "$DB" >&2
  else
    printf '  no pre-deploy database existed; move %s aside\n' "$DB" >&2
  fi
  printf '  ln -sfn %s %s/current.next && mv -T %s/current.next %s/current; systemctl start %s\n' "${previous:-<previous release>}" "$ROOT" "$ROOT" "$ROOT" "$UNIT" >&2
  exit 3
fi
if [[ -z "$previous" ]]; then
  "$SYSTEMCTL" stop "$UNIT" || true
  die "no previous release to roll back to; $UNIT stopped" 4
fi
swap_link "$previous"
"$SYSTEMCTL" restart "$UNIT" || true
if healthy; then
  die "rolled back to $previous (user_version unchanged at $pre_version); $release kept for inspection" 1
fi
"$SYSTEMCTL" stop "$UNIT" || true
die "rollback to $previous is also unhealthy; $UNIT stopped" 5
