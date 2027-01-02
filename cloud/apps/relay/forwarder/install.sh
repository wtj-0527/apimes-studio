#!/bin/bash
# Run by deploy.sh on the server, from the unpacked upload. Keeps the settings, key and certificate that exist.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
dir=/opt/apimes-forwarder
umask 077
mkdir -p "$dir"
exec 8>>"$dir/.manager.lock"
flock -n 8
if [ -e "$dir/compose.yml" ]; then
  states=$(docker compose -f "$dir/compose.yml" ps -a --format '{{.State}}' relay)
  if [[ -n $states && $states != exited ]]; then
    echo "Stop the relay through the maintenance gate before replacing its files." >&2
    exit 1
  fi
fi
if [ ! -e "$dir/.env" ]; then
  cat > "$dir/.env" <<EOF
# This machine's public name, and its network interface.
FORWARDER_DOMAIN=
FORWARDER_INTERFACE=eth0
# The relay that schedules, and the sign-in service it trusts (the same values that relay uses).
APIMES_STUDIO_RELAY_FORWARD_TO=
APIMES_STUDIO_RELAY_AUTH_ISSUER=
APIMES_STUDIO_RELAY_JWKS_URL=
# The scheduling relay gets this as APIMES_STUDIO_RELAY_FORWARDER_KEY. Changing it there revokes this machine, unless the old one is kept for a while (README.md).
APIMES_STUDIO_RELAY_FORWARD_KEY=$(openssl rand -hex 32)
# This machine's own; nothing else accepts it.
APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY=$(openssl rand -hex 32)
EOF
fi
rm -rf "$dir/app"
cp -R "$here/app" "$dir/app"
cp "$here/compose.yml" "$here/Caddyfile" "$dir/"
chmod 711 "$dir"
chmod -R a+rX,go-w "$dir/app" "$dir/Caddyfile"
install -d -o 1000 -g 1000 -m 700 "$dir/caddy"
install -d -o 1000 -g 1000 -m 700 "$dir/reports"
echo "Installed in $dir. Fill in $dir/.env, then: docker compose -f $dir/compose.yml up -d"
