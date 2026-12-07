#!/usr/bin/env bash
# Mes fork layer: publish APIMes Studio installers to its download site, https://download.apimes.com
# (Cloudflare R2 bucket apimes-studio-downloads with that custom domain). The source repository is
# private, so GitHub Releases are not a download channel. Layout: src/shared/mes/apimes-studio-downloads.ts.
#
# Usage:
#   publish-download-site.sh page
#   publish-download-site.sh desktop <stable|nightly> <version> <commit> <dir with apimes-studio-* files>
#   publish-download-site.sh android <version> <version code> <signer cert sha256> <apk>
#
# Environment: R2_ENDPOINT (https://<account>.r2.cloudflarestorage.com), R2_BUCKET, R2_ACCESS_KEY_ID,
# R2_SECRET_ACCESS_KEY (an R2 token limited to the bucket), optional PUBLIC_BASE.
# Needs only bash, curl (7.75+ for --aws-sigv4) and sha256sum.
#
# Versioned files are immutable and uploaded first; latest.json is replaced last, so a reader never
# sees a manifest naming files that are not there yet. Every upload is read back through the public
# domain and compared by size.

set -euo pipefail

: "${R2_ENDPOINT:?}" "${R2_BUCKET:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"
PUBLIC_BASE="${PUBLIC_BASE:-https://download.apimes.com}"
SITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../apimes-download-site" && pwd)"
IMMUTABLE='public, max-age=31536000, immutable'
REVALIDATE='no-cache'

log() { printf '[download-site] %s\n' "$*" >&2; }

content_type() {
  case "$1" in
    *.json) echo 'application/json; charset=utf-8' ;;
    *.html) echo 'text/html; charset=utf-8' ;;
    *.webp) echo 'image/webp' ;;
    *.txt | *.sha256) echo 'text/plain; charset=utf-8' ;;
    *.apk) echo 'application/vnd.android.package-archive' ;;
    *) echo 'application/octet-stream' ;;
  esac
}

file_bytes() { wc -c <"$1" | tr -d ' '; }

# put <local file> <key> <cache-control>
put() {
  local file="$1" key="$2" cache="$3" bytes public got
  bytes="$(file_bytes "$file")"
  log "upload $key ($bytes bytes)"
  curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 \
    --aws-sigv4 'aws:amz:auto:s3' --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" \
    -H 'x-amz-content-sha256: UNSIGNED-PAYLOAD' \
    -H "Content-Type: $(content_type "$key")" \
    -H "Cache-Control: $cache" \
    --upload-file "$file" \
    "$R2_ENDPOINT/$R2_BUCKET/$key" >/dev/null
  public="$PUBLIC_BASE/$key"
  # HEAD with a cache-busting query: the edge must answer from the bucket, not a cached copy.
  got="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 --head \
    "$public?v=$RANDOM$RANDOM" | tr -d '\r' | sed -n 's/^[Cc]ontent-[Ll]ength: *//p' | tail -1)"
  if [ -z "$got" ]; then
    # The edge drops Content-Length on pages it may rewrite (HTML); those are small, so read them.
    got="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 \
      --output /dev/null --write-out '%{size_download}' "$public?v=$RANDOM$RANDOM")"
  fi
  if [ "$got" != "$bytes" ]; then
    log "::error::$public serves $got bytes, uploaded $bytes"
    return 1
  fi
}

json_string() {
  # Values here are versions, hex digests, file names and URLs we build; refuse anything needing escapes.
  if [[ "$1" =~ [\"\\[:cntrl:]] ]]; then
    log "::error::refusing to write '$1' into a manifest"
    return 1
  fi
  printf '"%s"' "$1"
}

publish_page() {
  put "$SITE_DIR/apimes-studio.webp" apimes-studio.webp 'public, max-age=86400'
  put "$SITE_DIR/index.html" index.html "$REVALIDATE"
}

publish_desktop() {
  local channel="$1" version="$2" commit="$3" dir="$4" prefix manifest first=1 name file
  case "$channel" in stable | nightly) ;; *) log "::error::channel must be stable or nightly"; return 1 ;; esac
  prefix="desktop/$channel/$version"
  manifest="$(mktemp)"
  shopt -s nullglob
  local files=("$dir"/apimes-studio-*)
  shopt -u nullglob
  if [ "${#files[@]}" -eq 0 ]; then
    log "::error::no apimes-studio-* files in $dir"
    return 1
  fi
  {
    printf '{"channel":%s,"version":%s,"commit":%s,"publishedAt":%s,"files":[' \
      "$(json_string "$channel")" "$(json_string "$version")" "$(json_string "$commit")" \
      "$(json_string "$(date -u +%Y-%m-%dT%H:%M:%SZ)")"
    for file in "${files[@]}"; do
      name="$(basename "$file")"
      put "$file" "$prefix/$name" "$IMMUTABLE"
      [ "$first" = 1 ] || printf ','
      first=0
      printf '{"name":%s,"url":%s,"bytes":%s,"sha256":%s}' \
        "$(json_string "$name")" "$(json_string "$PUBLIC_BASE/$prefix/$name")" \
        "$(file_bytes "$file")" "$(json_string "$(sha256sum "$file" | cut -d ' ' -f 1)")"
    done
    printf ']}\n'
  } >"$manifest"
  if [ -f "$dir/SHA256SUMS.txt" ]; then
    put "$dir/SHA256SUMS.txt" "$prefix/SHA256SUMS.txt" "$IMMUTABLE"
  fi
  put "$manifest" "desktop/$channel/latest.json" "$REVALIDATE"
  rm -f "$manifest"
  publish_page
}

publish_android() {
  local version="$1" code="$2" cert="$3" apk="$4" name prefix manifest sha bytes sidecar
  name="apimes-studio-android-$version.apk"
  prefix="android/$version"
  sha="$(sha256sum "$apk" | cut -d ' ' -f 1)"
  bytes="$(file_bytes "$apk")"
  sidecar="$(mktemp)"
  printf '%s *%s\n' "$sha" "$name" >"$sidecar"
  put "$apk" "$prefix/$name" "$IMMUTABLE"
  put "$sidecar" "$prefix/$name.sha256" "$IMMUTABLE"
  manifest="$(mktemp)"
  printf '{"version":%s,"versionCode":%s,"apkUrl":%s,"bytes":%s,"sha256":%s,"certSha256":%s,"publishedAt":%s}\n' \
    "$(json_string "$version")" "$(printf '%d' "$code")" "$(json_string "$PUBLIC_BASE/$prefix/$name")" \
    "$bytes" "$(json_string "$sha")" "$(json_string "$cert")" \
    "$(json_string "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" >"$manifest"
  put "$manifest" android/latest.json "$REVALIDATE"
  rm -f "$manifest" "$sidecar"
  publish_page
}

case "${1:-}" in
  page) publish_page ;;
  desktop) shift; [ "$#" -eq 4 ] || { log 'usage: desktop <channel> <version> <commit> <dir>'; exit 2; }; publish_desktop "$@" ;;
  android) shift; [ "$#" -eq 4 ] || { log 'usage: android <version> <code> <cert sha256> <apk>'; exit 2; }; publish_android "$@" ;;
  *) log 'usage: publish-download-site.sh page | desktop ... | android ...'; exit 2 ;;
esac
