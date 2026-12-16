#!/usr/bin/env bash
# Packs the built connector (dist + production dependencies only) for connector-deploy.yml.
# Usage (from cloud/, after `pnpm --filter @apimes-cloud/connector... build`): package.sh <commit> <out-dir>
set -euo pipefail
commit="${1:?commit}"
out="${2:?out dir}"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "commit must be a 40-char lowercase SHA" >&2; exit 2; }
test -f apps/connector/dist/main.js || { echo "apps/connector/dist/main.js missing; build first" >&2; exit 2; }

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

work="$(mktemp -d "${TMPDIR:-/tmp}/connector-pack.XXXXXX")"
trap 'rm -rf "$work"' EXIT
pnpm --filter @apimes-cloud/connector deploy --prod --offline "$work/deploy" >/dev/null

stage="$work/connector-$commit"
mkdir -p "$stage"
cp -R "$work/deploy/dist" "$work/deploy/node_modules" "$work/deploy/package.json" "$stage/"
# The user_version this build migrates to; the host refuses to deploy it over a newer database.
schema="$(cd "$stage" && node --no-warnings --input-type=module -e 'const { SCHEMA_VERSION } = await import("./dist/outbox.js"); console.log(SCHEMA_VERSION)')"
[[ "$schema" =~ ^[0-9]+$ ]] || { echo "dist/outbox.js does not export SCHEMA_VERSION" >&2; exit 2; }
printf 'commit=%s\nschema_version=%s\nnode_major=24\n' "$commit" "$schema" >"$stage/DEPLOY-MANIFEST"
(cd "$stage" && find . -type f | LC_ALL=C sort | while IFS= read -r f; do sha256 "$f"; done >"$work/SHA256SUMS")
mv "$work/SHA256SUMS" "$stage/SHA256SUMS"

mkdir -p "$out"
tarball="$out/connector-$commit.tar.gz"
if [[ "$(tar --version 2>/dev/null)" == *GNU* ]]; then
  tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -C "$work" -czf "$tarball" "connector-$commit"
else
  tar -C "$work" -czf "$tarball" "connector-$commit"
fi
digest="$(sha256 "$tarball" | cut -d' ' -f1)"
printf '%s  %s\n' "$digest" "connector-$commit.tar.gz" >"$out/connector-$commit.tar.gz.sha256"
printf 'commit=%s\nsha256=%s\nschema_version=%s\n' "$commit" "$digest" "$schema"
