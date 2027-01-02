#!/bin/bash
# Build the relay from a git ref and install it as a forwarder: deploy.sh root@host [ref]. Does not start it.
set -euo pipefail
exec 9>>"${RELAY_OPERATOR_LOCK:?}"
flock -n 9
host=$1 ref=${2:-origin/main}
here=$(cd "$(dirname "$0")" && pwd)
build=$(mktemp -d "${TMPDIR:-/tmp}/apimes-forwarder.XXXXXX")
trap 'rm -rf "$build"' EXIT
mkdir -p "$build/src" "$build/up/app"
git -C "$(git -C "$here" rev-parse --show-toplevel)" archive "$ref" cloud src/packages | tar x -C "$build/src"
cp "$build/src/cloud/apps/relay/forwarder/"{compose.yml,Caddyfile,install.sh} "$build/up/"
cd "$build/src/cloud"
pnpm install --frozen-lockfile --ignore-scripts --filter @apimes-cloud/relay... --filter orca-cloud
for p in postgres-schema relay-contract relay; do pnpm --filter "@apimes-cloud/$p" build; done
echo 'allowUnusedPatches: true' >> pnpm-workspace.yaml
pnpm --filter @apimes-cloud/relay --prod deploy --legacy "$build/out"
cp -RP "$build/out/"{dist,node_modules,package.json} "$build/up/app/"
COPYFILE_DISABLE=1 tar cz -C "$build/up" . | ssh "$host" 'set -e; d=$(mktemp -d); trap "rm -rf $d" EXIT; tar xz -C "$d"; bash "$d/install.sh"'
