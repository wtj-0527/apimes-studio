#!/usr/bin/env bash
set -euo pipefail
export APIMES_STUDIO_BACKGROUND_LAUNCH=1
dir=$(mktemp -d /tmp/desktop-link.XXXXXXXX)
children=()
cleanup(){
 for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
 rm -r "$dir"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
base=config/scripts/desktop-link
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))" > "$dir/seed"
node --import tsx "$base/hub.mts" "$dir" 127.0.0.1 &
children+=($!)
while [[ ! -s $dir/port ]]; do kill -0 "${children[0]}"; (( SECONDS < 30 )); sleep .1; done
for side in host device; do
 node --import tsx "$base/endpoint.mts" "$dir" "$side" "${1:-switch}" 127.0.0.1 127.0.0.1 "${2:-5}" &
 children+=($!)
done
while kill -0 "${children[2]}" 2>/dev/null; do
 (( SECONDS < ${2:-5} + 350 ))
 if ! kill -0 "${children[1]}" 2>/dev/null && [[ ! -f $dir/done ]]; then exit 1; fi
 sleep .2
done
wait "${children[2]}"
wait "${children[1]}"
cat "$dir/host.json" "$dir/device.json"
