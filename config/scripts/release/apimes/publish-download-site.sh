#!/usr/bin/env bash
# Mes fork layer: publish APIMes Studio installers to its download site, https://download.apimes.com
# (Cloudflare R2 bucket apimes-studio-downloads with that custom domain). GitHub Releases are not a
# download channel. Layout: src/shared/mes/apimes-studio-downloads.ts. The site has no page: the
# APIMes home page reads latest.json and links the files (the bucket allows its origins via CORS).
#
# Usage:
#   publish-download-site.sh desktop <stable|nightly> <version> <commit> <dir with apimes-studio-* files>
#   publish-download-site.sh android <version> <version code> <signer cert sha256> <apk>
#   publish-download-site.sh prune <desktop/<channel>|android> <current version>   (DRY_RUN=1: list only)
#
# Environment: R2_ENDPOINT (https://<account>.r2.cloudflarestorage.com), R2_BUCKET, R2_ACCESS_KEY_ID,
# R2_SECRET_ACCESS_KEY (an R2 token limited to the bucket), optional PUBLIC_BASE. desktop also reads
# MAC_SIGNED=true when the macOS builds carry a Developer ID and notarization ticket, and optional
# COUNTED_BASE (the APIMes link that counts a download, then redirects to PUBLIC_BASE).
# Needs only bash, curl (7.75+ for --aws-sigv4), sha256sum and sort -V. After each publish the
# channel keeps only its newest KEEP_VERSIONS versions (default 1), so the bucket stays well inside
# R2's free 10 GB. Older versions keep only their few-KB integrity.json, so APIMes can still tell an
# official copy of an old version from a modified one.
#
# Versioned files are immutable and uploaded first; latest.json is replaced last, so a reader never
# sees a manifest naming files that are not there yet. Every upload is read back through the public
# domain and compared by size.

set -euo pipefail

: "${R2_ENDPOINT:?}" "${R2_BUCKET:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"
PUBLIC_BASE="${PUBLIC_BASE:-https://download.apimes.com}"
# APIMes counts each installer fetched through it (module studioplan, GET /studio-plan/download/<path>)
# for the home page's download total, then redirects here. The updater manifests name their
# installers through it, so an auto-update counts like a download from the home page.
COUNTED_BASE="${COUNTED_BASE:-https://www.apimes.com/api/v1/studio-plan/download}"
IMMUTABLE='public, max-age=31536000, immutable'
REVALIDATE='no-cache'

log() { printf '[download-site] %s\n' "$*" >&2; }

content_type() {
  case "$1" in
    *.json) echo 'application/json; charset=utf-8' ;;
    *.txt | *.sha256) echo 'text/plain; charset=utf-8' ;;
    *.yml) echo 'text/yaml; charset=utf-8' ;;
    *.apk) echo 'application/vnd.android.package-archive' ;;
    *) echo 'application/octet-stream' ;;
  esac
}

file_bytes() { wc -c <"$1" | tr -d ' '; }

# counted_manifest <latest*.yml> <key prefix> <out>: the manifest with each installer it lists
# (`  - url: <file>`) named by its counted link. The block map electron-updater reads next to an
# installer (<url>.blockmap) is redirected by the same link uncounted. Absolute urls stay as they are.
counted_manifest() {
  local base="$COUNTED_BASE/$2"
  sed -E "s#^([[:space:]]*-[[:space:]]+url:[[:space:]]+)([0-9A-Za-z][0-9A-Za-z._+-]*)[[:space:]]*\$#\1${base//#/\\#}/\2#" "$1" >"$3"
}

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
    # The edge may drop Content-Length on compressed text (manifests); those are small, so read them.
    got="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 \
      --output /dev/null --write-out '%{size_download}' "$public?v=$RANDOM$RANDOM")"
  fi
  if [ "$got" != "$bytes" ]; then
    log "::error::$public serves $got bytes, uploaded $bytes"
    return 1
  fi
}

# Bucket listing and deletes (S3 API), for pruning old versions.
r2_list() {
  # r2_list <prefix> [delimiter]: one key or common prefix per line.
  local prefix="$1" delimiter="${2:-}" token="" page args
  page="$(mktemp)"
  while :; do
    args=(--data-urlencode list-type=2 --data-urlencode max-keys=1000 --data-urlencode "prefix=$prefix")
    [ -n "$delimiter" ] && args+=(--data-urlencode "delimiter=$delimiter")
    [ -n "$token" ] && args+=(--data-urlencode "continuation-token=$token")
    curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 -G "${args[@]}" \
      --aws-sigv4 'aws:amz:auto:s3' --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" \
      "$R2_ENDPOINT/$R2_BUCKET" >"$page"
    if [ -n "$delimiter" ]; then
      grep -o '<Prefix>[^<]*</Prefix>' "$page" | sed 's/<[^>]*>//g' | grep -vx "$prefix" || true
    else
      grep -o '<Key>[^<]*</Key>' "$page" | sed 's/<[^>]*>//g' || true
    fi
    token="$(grep -o '<NextContinuationToken>[^<]*</NextContinuationToken>' "$page" | sed 's/<[^>]*>//g' || true)"
    [ -n "$token" ] || break
  done
  rm -f "$page"
}

r2_delete() {
  if [ "${DRY_RUN:-}" = 1 ]; then
    log "would delete $1"
    return 0
  fi
  curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 -X DELETE \
    --aws-sigv4 'aws:amz:auto:s3' --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" \
    "$R2_ENDPOINT/$R2_BUCKET/$1" >/dev/null
}

# Keep the bucket inside R2's free storage (10 GB): under <channel prefix>/ only the newest
# KEEP_VERSIONS versions stay whole (default 1: the one just published, which is never removed).
# An older version keeps its integrity.json (the official build hashes the APIMes heartbeat checks
# installs against); its installers, update manifests and checksums go. Each nightly is ~1.7 GB.
prune_versions() {
  local base="$1" current="$2" keep="${KEEP_VERSIONS:-1}" dir version key
  [[ "$keep" =~ ^[1-9][0-9]*$ ]] || { log "::error::KEEP_VERSIONS must be a positive number"; return 1; }
  local versions=()
  while IFS= read -r dir; do
    version="${dir#"$base/"}"
    version="${version%/}"
    [[ "$version" =~ ^[0-9A-Za-z.+-]+$ ]] && versions+=("$version")
  done < <(r2_list "$base/" /)
  [ "${#versions[@]}" -gt "$keep" ] || return 0
  local old
  old="$(printf '%s\n' "${versions[@]}" | sort -V | head -n "-$keep")"
  while IFS= read -r version; do
    [ -n "$version" ] && [ "$version" != "$current" ] || continue
    log "prune $base/$version/"
    while IFS= read -r key; do
      [ -n "$key" ] && [ "${key##*/}" != integrity.json ] && r2_delete "$key"
    done < <(r2_list "$base/$version/")
  done <<<"$old"
}

json_string() {
  # Values here are versions, hex digests, file names and URLs we build; refuse anything needing escapes.
  if [[ "$1" =~ [\"\\[:cntrl:]] ]]; then
    log "::error::refusing to write '$1' into a manifest"
    return 1
  fi
  printf '"%s"' "$1"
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
    printf '{"channel":%s,"version":%s,"commit":%s,"publishedAt":%s,"macSigned":%s,"files":[' \
      "$(json_string "$channel")" "$(json_string "$version")" "$(json_string "$commit")" \
      "$(json_string "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" \
      "$([ "${MAC_SIGNED:-}" = true ] && echo true || echo false)"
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
  # electron-updater's manifests, block maps and Mac zips (src/main/updater/mes-update-feed.ts) sit
  # next to the installers they name; latest.json, written last, is what makes the build visible.
  if [ -d "$dir/updater" ]; then
    local counted
    for file in "$dir"/updater/*; do
      case "$file" in
        *.yml)
          counted="$(mktemp)"
          counted_manifest "$file" "$prefix" "$counted"
          put "$counted" "$prefix/$(basename "$file")" "$IMMUTABLE"
          rm -f "$counted"
          ;;
        *) put "$file" "$prefix/$(basename "$file")" "$IMMUTABLE" ;;
      esac
    done
  fi
  # The app.asar hashes APIMes checks heartbeats against (asar-integrity.cjs).
  local integrity hashes=() hash
  shopt -s nullglob
  for file in "$dir"/integrity/asar-*.sha256; do
    hash="$(tr -d '[:space:]' <"$file")"
    [[ "$hash" =~ ^[0-9a-f]{64}$ ]] || { log "::error::bad hash in $file"; return 1; }
    hashes+=("$(json_string "$hash")")
  done
  shopt -u nullglob
  if [ "${#hashes[@]}" -gt 0 ]; then
    integrity="$(mktemp)"
    printf '{"version":%s,"asar_sha256":[%s]}\n' "$(json_string "$version")" "$(IFS=,; echo "${hashes[*]}")" >"$integrity"
    put "$integrity" "$prefix/integrity.json" "$IMMUTABLE"
    rm -f "$integrity"
  fi
  put "$manifest" "desktop/$channel/latest.json" "$REVALIDATE"
  rm -f "$manifest"
  prune_versions "desktop/$channel" "$version"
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
  prune_versions android "$version"
}

case "${1:-}" in
  desktop) shift; [ "$#" -eq 4 ] || { log 'usage: desktop <channel> <version> <commit> <dir>'; exit 2; }; publish_desktop "$@" ;;
  # Ops: prune one channel by hand, e.g. `DRY_RUN=1 ... prune desktop/nightly 0.0.0-nightly.78`.
  prune) shift; [ "$#" -eq 2 ] || { log 'usage: prune <desktop/<channel>|android> <current version>'; exit 2; }; prune_versions "$@" ;;
  android) shift; [ "$#" -eq 4 ] || { log 'usage: android <version> <code> <cert sha256> <apk>'; exit 2; }; publish_android "$@" ;;
  *) log 'usage: publish-download-site.sh desktop ... | android ...'; exit 2 ;;
esac
