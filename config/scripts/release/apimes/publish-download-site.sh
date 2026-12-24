#!/usr/bin/env bash
# APIMes fork layer: publish APIMes Studio installers to its download site, https://download.apimes.com
# (Cloudflare R2 bucket apimes-studio-downloads with that custom domain). Nightly assets may redirect
# to GitHub Releases. Layout: src/shared/apimes/apimes-studio-downloads.ts. The site has no page: the
# APIMes home page reads latest.json and links the files (the bucket allows its origins via CORS).
#
# Usage:
#   publish-download-site.sh nightly-release <version> <commit> <title> <notes> <rolling assets...>   GitHub only
#   publish-download-site.sh desktop <stable|nightly> <version> <commit> <dir>       Windows + Linux
#   publish-download-site.sh desktop-mac <stable|nightly> <version> <commit> <dir>   macOS, staged
#   publish-download-site.sh mac-pending <stable|nightly>     print the staged macOS build awaiting Apple
#   publish-download-site.sh mac-restage <stable|nightly> <dir> <snapshot>   swap in the stapled dmgs of <dir>
#   publish-download-site.sh mac-promote <stable|nightly> <pending>     list the staged macOS build in latest.json
#   publish-download-site.sh mac-fail <stable|nightly>        Apple refused the staged macOS build
#   publish-download-site.sh reconcile <stable|nightly>       re-merge the macOS build into latest.json
#   publish-download-site.sh android <version> <version code> <signer cert sha256> <apk>
#   publish-download-site.sh prune <desktop/<channel>|android> <current version>   (DRY_RUN=1: list only)
#
# Environment: R2_ENDPOINT (https://<account>.r2.cloudflarestorage.com), R2_BUCKET, R2_ACCESS_KEY_ID,
# R2_SECRET_ACCESS_KEY (an R2 token limited to the bucket), optional PUBLIC_BASE and COUNTED_BASE
# (the APIMes link that counts a download, then redirects to PUBLIC_BASE). desktop-mac reads
# MAC_SIGNED=true for a Developer ID build, whose <dir>/notary.json lists its Apple notarization
# submissions, and optional TAG (its GitHub release). Nightly CI passes GH_TOKEN for gh uploads
# and pruning. APIMES_NIGHTLY_GITHUB=true moves Windows/Linux and runtime payloads off R2.
# Needs bash, curl (7.75+ for --aws-sigv4), jq,
# sha256sum and sort -V.
#
# macOS builds wait for Apple's notarization, which can take hours, so they are published on their
# own (docs/apimes/FORK.md, "Desktop releases"): the release workflow stages them under their version
# folder and records them in desktop/<channel>/mac-pending.json; apimes-mac-notarize.yml promotes
# them once Apple accepts, into desktop/<channel>/latest-mac.json. latest.json is Windows and Linux
# from the newest release plus the files of latest-mac.json (macVersion, macSigned). Both sides
# write latest.json and integrity.json with conditional writes (If-Match), so neither loses the
# other's part. Clients that predate macVersion pin latest.json's folder, so it also gets a copy of
# the macOS build's latest-mac.yml.
#
# Keep only referenced and just-published versions. Older versions
# keep only their few-KB integrity.json, so APIMes can still tell an official copy of an old version
# from a modified one.
#
# Versioned files are uploaded first; latest.json is replaced last, so a reader never sees a
# manifest naming files that are not there yet. Signed DMGs are checked via authenticated GET. Other uploads are checked by public size.

set -euo pipefail
source "$(dirname "$0")/release-upload.sh"

PUBLIC_BASE="${PUBLIC_BASE:-https://download.apimes.com}"
# APIMes counts each installer fetched through it (module studioplan, GET /studio-plan/download/<path>)
# for the home page's download total, then redirects here. The updater manifests name their
# installers through it, so an auto-update counts like a download from the home page.
COUNTED_BASE="${COUNTED_BASE:-https://www.apimes.com/api/v1/studio-plan/download}"
IMMUTABLE='public, max-age=31536000, immutable'
REVALIDATE='no-cache'
# Files whose name has this in them are the macOS build's (installers, update zips, block maps).
MAC_MARK='-macos-'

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

check_channel() {
  case "$1" in stable | nightly) ;; *) log "::error::channel must be stable or nightly"; return 1 ;; esac
}

# counted_manifest <latest*.yml> <key prefix> <out>: the manifest with each installer it lists
# (`  - url: <file>`) named by its counted link. The block map electron-updater reads next to an
# installer (<url>.blockmap) is redirected by the same link uncounted. Absolute urls stay as they are,
# so a copy of the manifest in another version's folder still names this version's files.
counted_manifest() {
  local base="$COUNTED_BASE/$2"
  if github_nightly "$2" && [[ "$1" != *-mac.yml ]]; then base="$NIGHTLY_URL"; fi
  sed -E "s#^([[:space:]]*-[[:space:]]+url:[[:space:]]+)([0-9A-Za-z][0-9A-Za-z._+-]*)[[:space:]]*\$#\1${base//#/\\#}/\2#" "$1" >"$3"
}

# verify_public <key> <bytes>: the public domain serves what was uploaded.
verify_public() {
  local public="$PUBLIC_BASE/$1" got
  # HEAD with a cache-busting query: the edge must answer from the bucket, not a cached copy.
  got="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 --head \
    "$public?v=$RANDOM$RANDOM" | tr -d '\r' | sed -n 's/^[Cc]ontent-[Ll]ength: *//p' | tail -1)"
  if [ -z "$got" ]; then
    # The edge may drop Content-Length on compressed text (manifests); those are small, so read them.
    got="$(curl --silent --show-error --fail --retry 5 --retry-all-errors --retry-delay 3 \
      --output /dev/null --write-out '%{size_download}' "$public?v=$RANDOM$RANDOM")"
  fi
  if [ "$got" != "$2" ]; then
    log "::error::$public serves $got bytes, uploaded $2"
    return 1
  fi
}

s3() {
  curl -q --silent --show-error --retry 5 --retry-all-errors --retry-delay 3 \
    --aws-sigv4 'aws:amz:auto:s3' --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" "$@"
}

NIGHTLY_URL=https://github.com/wtj-0527/apimes-studio/releases/download/apimes-nightly

github_nightly() {
  [[ "$1" == desktop/nightly/* && "${APIMES_NIGHTLY_GITHUB:-}" = true ]]
}

# Match only the two Cloudflare filters in docs/apimes/FORK.md. New companions default to R2.
nightly_redirect() {
  case "$1" in
    runtime/*)
      case "${1%.sha256}" in
        runtime/apimes-studio-runtime-linux-x64 | runtime/apimes-studio-runtime-win32-x64.exe | runtime/apimes-studio-runtime-darwin-arm64) return 0 ;;
      esac ;;
    *)
      case "${1%.blockmap}" in
        apimes-studio-*-windows-x64-setup.exe | apimes-studio-*-linux-*.AppImage | apimes-studio-*-linux-*.deb) return 0 ;;
      esac ;;
  esac
  return 1
}

nightly_assets() {
  local id
  id="$(gh api repos/wtj-0527/apimes-studio/releases/tags/apimes-nightly --jq .id)" || return 1
  gh api --paginate "repos/wtj-0527/apimes-studio/releases/$id/assets?per_page=100" | jq -se 'add | arrays'
}

refresh_nightly() {
  local version="$1" sha="$2" title="$3" notes="$4" tag=apimes-nightly newest
  shift 4
  # A queued rerun keeps its original run number. Either the title or the assets may be ahead.
  newest="$(gh release view "$tag" --json name,assets | jq -er '
    [.name, .assets[].name] | map(capture("-nightly\\.(?<run>[0-9]+)").run | tonumber) | max // 0')"
  [[ "$version" =~ -nightly\.[0-9]+$ ]] || return 1
  if [ "$newest" -gt "${version##*.}" ]; then
    log "skip rolling release changes for superseded $version"
    return 0
  fi
  upload_release "$tag" rolling '[]' "$@"
  gh api --method PATCH "repos/$GH_REPO/git/refs/tags/$tag" -f sha="$sha" -F force=true >/dev/null ||
    echo "::warning::Could not move $tag to $sha"
  gh release edit "$tag" --target "$sha" ||
    echo "::warning::Could not update $tag target to $sha"
  gh release edit "$tag" --prerelease --title "$title" --notes-file "$notes" ||
    echo "::warning::Could not update $tag title and notes"
}

# Never clobber a versioned URL on retry, even after a lost upload response.
nightly_asset() (
  local file="$1" key="$2" name version tmp digest redirects
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  name="${file##*/}"
  version="${key#desktop/nightly/}"
  version="${version%%/*}"
  if [[ "$key" == */runtime/* ]]; then name="apimes-studio-$version-${name#apimes-studio-}"; fi
  [[ "$name" == "apimes-studio-$version-"* ]] || { log "unexpected nightly asset $name"; return 1; }
  digest="$(sha256sum "$file" | cut -d ' ' -f 1)"
  if [ "$name" != "${file##*/}" ]; then cp "$file" "$tmp/$name"; file="$tmp/$name"; fi
  upload_release apimes-nightly immutable "$inventory" "$file" >&2
  if github_nightly "$key"; then
    redirects="$(curl -q --fail --silent --show-error --location --proto '=https' --retry 5 --retry-all-errors \
      --output "$tmp/download" --write-out '%{num_redirects}' "$PUBLIC_BASE/$key")"
    [ "$redirects" -gt 0 ] && [ "$(file_bytes "$tmp/download")" = "$(file_bytes "$file")" ] &&
      [ "$(sha256sum "$tmp/download" | cut -d ' ' -f 1)" = "$digest" ] ||
      { log "::error::nightly verification failed: $key"; return 1; }
  fi
)

# put <local file> <key> <cache-control>
put() {
  local file="$1" key="$2" cache="$3" bytes
  bytes="$(file_bytes "$file")"
  log "upload $key ($bytes bytes)"
  s3 --fail -H 'x-amz-content-sha256: UNSIGNED-PAYLOAD' \
    -H "Content-Type: $(content_type "$key")" -H "Cache-Control: $cache" \
    --upload-file "$file" "$R2_ENDPOINT/$R2_BUCKET/$key" >/dev/null
  case "$key" in
    desktop/*/staged/*.enc | desktop/*/stapled/*/*.dmg) return 0 ;;
    *) verify_public "$key" "$bytes" ;;
  esac
}

# r2_get <key> <out>: reads a key from the bucket itself (no edge cache) and prints its ETag.
# Returns 1 when the key does not exist.
r2_get() {
  local headers code
  headers="$(mktemp)"
  code="$(s3 --dump-header "$headers" --output "$2" --write-out '%{http_code}' "$R2_ENDPOINT/$R2_BUCKET/$1")"
  case "$code" in
    200) tr -d '\r' <"$headers" | sed -n 's/^[Ee][Tt][Aa][Gg]: *//p' | tail -1; rm -f "$headers" ;;
    404) rm -f "$headers"; : >"$2"; return 1 ;;
    *) rm -f "$headers"; log "::error::GET $1: HTTP $code"; return 2 ;;
  esac
}

# put_if <local file> <key> <cache-control> <etag|"">: writes only if the key is still at <etag>
# (or still missing for ""). Returns 3 when another writer got there first.
put_if() {
  local file="$1" key="$2" cache="$3" etag="$4" bytes code condition
  bytes="$(file_bytes "$file")"
  if [ -n "$etag" ]; then condition="If-Match: $etag"; else condition='If-None-Match: *'; fi
  log "upload $key ($bytes bytes, $condition)"
  code="$(s3 -H 'x-amz-content-sha256: UNSIGNED-PAYLOAD' -H "$condition" \
    -H "Content-Type: $(content_type "$key")" -H "Cache-Control: $cache" \
    --upload-file "$file" --output /dev/null --write-out '%{http_code}' "$R2_ENDPOINT/$R2_BUCKET/$key")"
  case "$code" in
    200) verify_public "$key" "$bytes" ;;
    412) log "$key changed meanwhile; merging again"; return 3 ;;
    *) log "::error::PUT $key: HTTP $code"; return 1 ;;
  esac
}

# update_json <key> <cache-control> <merge function> [args]: read, merge, conditionally write, until
# no other writer interleaves. The function is called as <fn> <current file, empty if missing> <out>
# [args] and returns 0 to write <out> or 10 when nothing needs writing.
update_json() {
  local key="$1" cache="$2" fn="$3" current next etag rc attempt
  shift 3
  current="$(mktemp)"
  next="$(mktemp)"
  for attempt in 1 2 3 4 5 6 7 8; do
    rc=0
    etag="$(r2_get "$key" "$current")" || rc=$?
    [ "$rc" -le 1 ] || return 1
    rc=0
    "$fn" "$current" "$next" "$@" || rc=$?
    if [ "$rc" = 10 ]; then rm -f "$current" "$next"; return 0; fi
    [ "$rc" = 0 ] || return 1
    rc=0
    put_if "$next" "$key" "$cache" "$etag" || rc=$?
    if [ "$rc" = 0 ]; then rm -f "$current" "$next"; return 0; fi
    [ "$rc" = 3 ] || return 1
    sleep "$attempt"
  done
  log "::error::$key kept changing; gave up"
  return 1
}

# read_json <key>: the bucket's copy of a manifest, or nothing.
read_json() {
  local out rc=0
  out="$(mktemp)"
  r2_get "$1" "$out" >/dev/null || rc=$?
  [ "$rc" -le 1 ] || { rm -f "$out"; return 1; }
  cat "$out"
  rm -f "$out"
}

# version_newer <a> <b>: a sorts after b (sort -V puts 1.0.0-x before 1.0.0, unlike semver; release
# versions here never share a core version across channels, so that does not matter).
version_newer() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]
}

# Bucket listing and deletes (S3 API), for pruning old versions.
r2_list() {
  # r2_list <prefix> [delimiter]: one key or common prefix per line.
  local prefix="$1" delimiter="${2:-}" token="" page args
  page="$(mktemp)" || return 1
  while :; do
    args=(--data-urlencode list-type=2 --data-urlencode max-keys=1000 --data-urlencode "prefix=$prefix")
    [ -n "$delimiter" ] && args+=(--data-urlencode "delimiter=$delimiter")
    [ -n "$token" ] && args+=(--data-urlencode "continuation-token=$token")
    s3 --fail -G "${args[@]}" "$R2_ENDPOINT/$R2_BUCKET" >"$page" || {
      rm -f "$page"
      return 1
    }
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
  s3 --fail -X DELETE "$R2_ENDPOINT/$R2_BUCKET/$1" >/dev/null
}

referenced_versions() {
  local base="$1" name names=()
  case "$base" in
    android) names=(latest.json) ;;
    desktop/stable | desktop/nightly) names=(latest.json latest-mac.json mac-pending.json) ;;
    *) return 1 ;;
  esac
  for name in "${names[@]}"; do
    read_json "$base/$name" | jq -ers '
      def valid: type == "string" and test("^[0-9][0-9A-Za-z.+-]*\\z");
      select(length == 1) | .[0] | select(.version | valid)
      | select((has("macVersion") | not) or (.macVersion | valid))
      | .version, (.macVersion // empty)' || return 1
  done
}

# A concurrent desktop upload may not be listed yet. Mac promotion only retires its former offers.
prunable() {
  local version="$1"
  [ "$version" != "$current" ] && ! grep -qxF -- "$version" <<<"$referenced" || return 1
  [ "$candidates" = all ] || grep -qxF -- "$version" <<<"$candidates"
}

prune_versions() {
  local base="$1" current="$2" candidates="${3-all}" dir version key referenced assets id name dirs keys
  [ -n "$candidates" ] || return 0
  if ! referenced="$(referenced_versions "$base")"; then
    log "::warning::skip pruning $base: incomplete manifests"
    return 0
  fi
  if [ "$base" = desktop/nightly ] && [ -n "${GH_TOKEN:-}" ]; then
    if ! assets="$(nightly_assets | jq -r '.[] | [(.id | numbers), .name] | @tsv')"; then
      log "::warning::could not list apimes-nightly assets"
      assets=""
    fi
    while IFS=$'\t' read -r id name; do
      [[ "$id" =~ ^[0-9]+$ ]] || continue
      [[ "$name" =~ ^apimes-studio-([0-9]+\.[0-9]+\.[0-9]+-nightly\.[0-9]+)-(windows|linux|macos|runtime)-[A-Za-z0-9._-]+$ ]] || continue
      prunable "${BASH_REMATCH[1]}" || continue
      log "prune apimes-nightly/$name"
      if [ "${DRY_RUN:-}" != 1 ]; then
        delete_release_asset "repos/wtj-0527/apimes-studio/releases/assets/$id" ||
          log "::warning::could not prune apimes-nightly/$name (asset $id)"
      fi
    done <<<"$assets"
  fi
  if ! dirs="$(r2_list "$base/" /)"; then
    log "::warning::could not list $base/"
    return 0
  fi
  while IFS= read -r dir; do
    version="${dir#"$base/"}"
    version="${version%/}"
    [[ "$version" =~ ^[0-9][0-9A-Za-z.+-]*$ ]] && prunable "$version" || continue
    log "prune $base/$version/"
    if ! keys="$(r2_list "$base/$version/")"; then
      log "::warning::could not list $base/$version/"
      continue
    fi
    while IFS= read -r key; do
      [[ "$key" == "$base/$version/"* ]] && [ "${key##*/}" != integrity.json ] || continue
      r2_delete "$key" || log "::warning::could not prune $key"
    done <<<"$keys"
  done <<<"$dirs"
}

json_string() {
  # Values here are versions, hex digests, file names and URLs we build; refuse anything needing escapes.
  if [[ "$1" =~ [\"\\[:cntrl:]] ]]; then
    log "::error::refusing to write '$1' into a manifest"
    return 1
  fi
  printf '"%s"' "$1"
}

now_utc() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# upload_build <prefix> <dir> <files json out>: uploads <dir>/apimes-studio-*, SHA256SUMS.txt,
# <dir>/updater/* and <dir>/runtime/* under <prefix>/ and writes the uploaded installers as a JSON array.
upload_build() {
  local prefix="$1" dir="$2" out="$3" first=1 name file counted
  local inventory=""
  if [[ "$prefix" == desktop/nightly/* ]]; then
    if github_nightly "$prefix"; then : "${GH_TOKEN:?}"; fi
    if [ -n "${GH_TOKEN:-}" ]; then inventory="$(nightly_assets)"; fi
  fi
  shopt -s nullglob
  local files=("$dir"/apimes-studio-*)
  shopt -u nullglob
  if [ "${#files[@]}" -eq 0 ]; then
    log "::error::no apimes-studio-* files in $dir"
    return 1
  fi
  {
    printf '['
    for file in "${files[@]}"; do
      name="$(basename "$file")"
      if [ "${4:-}" = true ] && [[ "$name" = *.dmg ]]; then
        local sealed
        sealed="$(mktemp)"
        node "$here/mac-stage.mjs" seal "$file" "$sealed"
        put "$sealed" "$prefix/staged/$name.enc" 'private, no-store'
        rm -f "$sealed"
      elif [[ "$prefix" == desktop/nightly/* ]] && nightly_redirect "$name"; then
        if [ -n "$inventory" ]; then nightly_asset "$file" "$prefix/$name"; fi
        if ! github_nightly "$prefix"; then put "$file" "$prefix/$name" "$IMMUTABLE"; fi
      else
        put "$file" "$prefix/$name" "$IMMUTABLE"
      fi
      [ "$first" = 1 ] || printf ','
      first=0
      printf '{"name":%s,"url":%s,"bytes":%s,"sha256":%s}' \
        "$(json_string "$name")" "$(json_string "$PUBLIC_BASE/$prefix/$name")" \
        "$(file_bytes "$file")" "$(json_string "$(sha256sum "$file" | cut -d ' ' -f 1)")"
    done
    printf ']\n'
  } >"$out"
  # The optional Bun AOT runtime and its checksums (src/main/apimes/updates/apimes-bun-aot-runtime.ts).
  if [ -d "$dir/runtime" ]; then
    for file in "$dir"/runtime/*; do
      [ -f "$file" ] || continue
      if github_nightly "$prefix" && nightly_redirect "runtime/${file##*/}"; then
        nightly_asset "$file" "$prefix/runtime/${file##*/}"
      else
        put "$file" "$prefix/runtime/${file##*/}" "$IMMUTABLE"
      fi
    done
  fi
  # electron-updater's manifests, block maps and Mac zips (src/main/updater/apimes-update-feed.ts) sit
  # next to the installers they name.
  if [ -d "$dir/updater" ]; then
    for file in "$dir"/updater/*; do
      [[ "$file" != *.yml ]] || continue
      if github_nightly "$prefix" && nightly_redirect "${file##*/}"; then
        nightly_asset "$file" "$prefix/${file##*/}"
      else
        put "$file" "$prefix/${file##*/}" "$IMMUTABLE"
      fi
    done
  fi
  if [ -f "$dir/SHA256SUMS.txt" ]; then
    put "$dir/SHA256SUMS.txt" "$prefix/SHA256SUMS.txt" "$IMMUTABLE"
  fi
  if [ -d "$dir/updater" ]; then
    for file in "$dir"/updater/*.yml; do
      [ -f "$file" ] || continue
      counted="$(mktemp)"
      counted_manifest "$file" "$prefix" "$counted"
      put "$counted" "$prefix/$(basename "$file")" "$IMMUTABLE"
      rm -f "$counted"
    done
  fi
}

merge_integrity() {
  # <current> <out> <version> <hashes json array>
  local base='{}'
  [ -s "$1" ] && base="$(cat "$1")"
  jq -c --arg v "$3" --argjson add "$4" '
    (if .version == $v then (.asar_sha256 // []) else [] end) as $have
    | if ($add - $have) == [] and .version == $v then halt_error(10) else . end
    | {version: $v, asar_sha256: (($have + $add) | unique)}' <<<"$base" >"$2" 2>/dev/null || return $?
}

# The app.asar hashes APIMes checks heartbeats against (asar-integrity.cjs), added to
# <prefix>/integrity.json next to the other systems' hashes of the same version.
publish_integrity() {
  local prefix="$1" version="$2" dir="$3" hashes=() hash file
  shopt -s nullglob
  for file in "$dir"/integrity/asar-*.sha256; do
    hash="$(tr -d '[:space:]' <"$file")"
    [[ "$hash" =~ ^[0-9a-f]{64}$ ]] || { log "::error::bad hash in $file"; return 1; }
    hashes+=("$(json_string "$hash")")
  done
  shopt -u nullglob
  [ "${#hashes[@]}" -gt 0 ] || return 0
  update_json "$prefix/integrity.json" "$REVALIDATE" merge_integrity "$version" "[$(IFS=,; echo "${hashes[*]}")]"
}

# Both channels allow the same commit to retry a version, even after a lost write response.
check_duplicate() {
  [ "$1" = "$2" ] && return 0
  log "::error::this version is already published from $1"
  return 1
}

# merge_latest <current latest.json> <out> <mac file or ""> <release file or "">: latest.json with
# the release's Windows/Linux part (unless the current one is newer) and the macOS build's part.
merge_latest() {
  local current='null' mac='null' release='null'
  [ -s "$1" ] && current="$(cat "$1")"
  [ -n "$3" ] && [ -s "$3" ] && mac="$(cat "$3")"
  [ -n "$4" ] && release="$(cat "$4")"
  if [ "$release" != null ] && [ "$current" != null ]; then
    local have want
    have="$(jq -r '.version // ""' <<<"$current")"
    want="$(jq -r '.version' <<<"$release")"
    if [ -n "$have" ] && version_newer "$have" "$want"; then
      log "latest.json already names $have, newer than $want; leaving it"
      release=null
    elif [ "$have" = "$want" ]; then
      check_duplicate "$(jq -r .commit <<<"$current")" "$(jq -r .commit <<<"$release")" || return 1
    fi
  fi
  [ "$release" != null ] || [ "$current" != null ] || return 10
  jq -c --arg mark "$MAC_MARK" --argjson current "$current" --argjson mac "$mac" --argjson release "$release" -n '
    ($release // $current) as $base
    | (if $mac != null then {version: $mac.version, signed: $mac.signed, files: $mac.files}
       elif $current != null then {version: ($current.macVersion // $current.version),
         signed: ($current.macSigned == true),
         files: [($current.files // [])[] | select(.name | contains($mark))]}
       else null end) as $m
    | ($base | {channel, version, commit, publishedAt}
       + {files: [(.files // [])[] | select(.name | contains($mark) | not)]})
    | if $m != null and ($m.files | length) > 0
      then . + {macVersion: $m.version, macSigned: $m.signed, files: (.files + $m.files)}
      else . + {macSigned: false} end
    | if . == $current then halt_error(10) else . end' \
    >"$2" 2>/dev/null || return $?
}

# Clients that predate macVersion pin latest.json's folder for macOS too, so that folder gets a copy
# of the macOS build's latest-mac.yml (its urls are absolute, naming the macOS build's own folder).
copy_mac_manifest() {
  local channel="$1" into="$2" mac_version="$3" source target rc=0
  [ -n "$mac_version" ] && [ "$mac_version" != "$into" ] || return 0
  source="$(mktemp)"
  target="$(mktemp)"
  r2_get "desktop/$channel/$mac_version/latest-mac.yml" "$source" >/dev/null || rc=$?
  if [ "$rc" = 0 ]; then
    rc=0
    r2_get "desktop/$channel/$into/latest-mac.yml" "$target" >/dev/null || rc=$?
    [ "$rc" -le 1 ] || return 1
    # The folder's own macOS build is staged there (awaiting Apple): an older build's copy would
    # replace it, and promotion copies nothing back (its version is the folder's).
    if [ "$rc" = 0 ] && grep -qxF "version: $into" "$target"; then
      rm -f "$source" "$target"
      return 0
    fi
    # Not immutable: a later macOS build replaces it.
    cmp -s "$source" "$target" || put "$source" "desktop/$channel/$into/latest-mac.yml" "$REVALIDATE"
  elif [ "$rc" = 1 ]; then
    log "::warning::desktop/$channel/$mac_version has no latest-mac.yml"
  else
    return 1
  fi
  rm -f "$source" "$target"
}

# write_latest <channel> [release part file]
write_latest() {
  local channel="$1" release="${2:-}" mac current version mac_version
  mac="$(mktemp)"
  read_json "desktop/$channel/latest-mac.json" >"$mac"
  current="$(mktemp)"
  read_json "desktop/$channel/latest.json" >"$current"
  version="$( (cat "${release:-/dev/null}"; cat "$current") | jq -rs 'map(select(.version)) | first | .version // ""')"
  # The macOS build latest.json will name: latest-mac.json's, else the one it names now (manifests
  # from before macVersion list macOS at the version of everything else).
  mac_version="$( (cat "$mac"; jq -c --arg mark "$MAC_MARK" \
    'select(any(.files[]?; .name | contains($mark))) | {version: (.macVersion // .version)}' "$current") |
    jq -rs 'first | .version // ""')"
  if [ -n "$version" ]; then copy_mac_manifest "$channel" "$version" "$mac_version"; fi
  update_json "desktop/$channel/latest.json" "$REVALIDATE" merge_latest "$mac" "$release"
  # latest.json may now name a newer release than the one the copy went to.
  read_json "desktop/$channel/latest.json" >"$current"
  version="$(jq -r '.version // empty' "$current")"
  mac_version="$(jq -r '.macVersion // empty' "$current")"
  if [ -n "$version" ]; then copy_mac_manifest "$channel" "$version" "$mac_version"; fi
  rm -f "$mac" "$current"
}

publish_desktop() {
  local channel="$1" version="$2" commit="$3" dir="$4" prefix files release live
  check_channel "$channel"
  live="$(read_json "desktop/$channel/latest.json")"
  if [ "$(jq -r '.version // empty' <<<"$live")" = "$version" ]; then
    check_duplicate "$(jq -r .commit <<<"$live")" "$commit" || return 1
  fi
  prefix="desktop/$channel/$version"
  files="$(mktemp)"
  upload_build "$prefix" "$dir" "$files"
  if jq -e --arg mark "$MAC_MARK" 'any(.[]; .name | contains($mark))' "$files" >/dev/null; then
    log "::error::macOS files go through desktop-mac, not desktop"
    return 1
  fi
  publish_integrity "$prefix" "$version" "$dir"
  release="$(mktemp)"
  jq -c --arg c "$channel" --arg v "$version" --arg sha "$commit" --arg at "$(now_utc)" \
    '{channel: $c, version: $v, commit: $sha, publishedAt: $at, files: .}' "$files" >"$release"
  write_latest "$channel" "$release"
  rm -f "$files" "$release"
  prune_versions "desktop/$channel" "$version"
}

# Stages a macOS build: its files go to its version folder (nothing names them yet) and
# mac-pending.json records it with its notarization submissions. An unsigned build has nothing to
# wait for and is promoted at once.
publish_desktop_mac() {
  local channel="$1" version="$2" commit="$3" dir="$4" prefix files pending submissions='[]' signed=false
  check_channel "$channel"
  prefix="desktop/$channel/$version"
  local current
  current="$(read_json "desktop/$channel/latest.json")"
  if ! jq -e --arg v "$version" --arg sha "$commit" '.version == $v and .commit == $sha' <<<"$current" >/dev/null || [ -z "$current" ]; then
    log "::error::Refusing to stage macOS for a superseded or unpublished build"
    return 1
  fi
  if [ "${MAC_SIGNED:-}" = true ]; then
    signed=true
    [ -s "$dir/notary.json" ] || { log "::error::a signed build needs $dir/notary.json"; return 1; }
    submissions="$(jq -c '[.[] | {id, name}]' "$dir/notary.json")"
    jq -e 'length > 0 and all(.[]; .id | test("^[0-9a-f-]{36}$"))' <<<"$submissions" >/dev/null ||
      { log "::error::$dir/notary.json lists no notarization submissions"; return 1; }
  fi
  files="$(mktemp)"
  upload_build "$prefix" "$dir" "$files" "$signed"
  if ! jq -e --arg mark "$MAC_MARK" 'all(.[]; .name | contains($mark))' "$files" >/dev/null; then
    log "::error::desktop-mac takes only macOS files"
    return 1
  fi
  publish_integrity "$prefix" "$version" "$dir"
  local source=null
  if [ "$signed" = true ]; then
    source="$(jq -nce --arg run "${GITHUB_RUN_ID:?}" --arg artifact "${MAC_ARTIFACT_ID:?}" \
      --arg sha "${GITHUB_SHA:?}" --arg digest "${MAC_ARTIFACT_DIGEST:?}" '
      select(([$run,$artifact] | all(test("^[1-9][0-9]*\\z"))) and
        ($sha | test("^[0-9a-f]{40}\\z")) and ($digest | test("^[0-9a-f]{64}\\z")))
      | {run:$run, artifact:$artifact, sha:$sha, digest:$digest}')"
  fi
  pending="$(mktemp)"
  jq -c --argjson source "$source" --arg v "$version" --arg sha "$commit" --arg tag "${TAG:-}" --arg at "$(now_utc)" \
    --argjson signed "$signed" --argjson submissions "$submissions" \
    '{version: $v, commit: $sha, tag: $tag, stagedAt: $at, signed: $signed, submissions: $submissions, files: .}
     | if $signed then . + {storage: "sealed-v1", source: $source} else . end' \
    "$files" >"$pending"
  put "$pending" "desktop/$channel/mac-pending.json" "$REVALIDATE"
  rm -f "$files" "$pending"
  if [ "$signed" = false ]; then
    promote_mac "$channel"
  else
    prune_versions "desktop/$channel" "$version"
  fi
}

# The staged build if it still waits for Apple (not yet promoted, not refused), else nothing.
mac_pending() {
  local channel="$1" pending promoted
  check_channel "$channel"
  pending="$(read_json "desktop/$channel/mac-pending.json")"
  [ -n "$pending" ] || return 0
  promoted="$(read_json "desktop/$channel/latest-mac.json" | jq -r '.version // empty')"
  jq -c --arg promoted "$promoted" 'select(.failed != true and .version != $promoted)' <<<"$pending"
}

here="$(cd "$(dirname "$0")" && pwd)"

mac_plan() {
  check_channel "$1"
  local digest
  digest="$(printf '%s' "$2" | shasum -a 256 | cut -d ' ' -f 1)"
  jq -ce --arg channel "$1" -f "$here/mac-plan.jq" <<<"$2" |
    jq -ce --arg snapshot "$digest" '. + {snapshot: $snapshot}'
}

fetch_mac() {
  local channel="$1" dir="$2" pending plan
  pending="$(mac_pending "$channel")"
  plan="$(mac_plan "$channel" "$pending")"
  [ "$(jq -er .snapshot <<<"$plan")" = "$3" ] || { log 'macOS staging changed'; return 1; }
  download_mac "$channel" "$dir" "$pending" "$plan"
}

download_mac() {
  local channel="$1" dir="$2" pending="$3" plan="$4" name prefix digest
  prefix="desktop/$channel/$(jq -er .version <<<"$plan")"
  mkdir "$dir"
  while read -r name; do
    case "$(jq -r '.storage // "legacy"' <<<"$pending")" in
      sealed-v1)
        r2_get "$prefix/staged/$name.enc" "$dir/$name.enc" >/dev/null
        node "$here/mac-stage.mjs" open "$dir/$name.enc" "$dir/$name"
        rm "$dir/$name.enc" ;;
      stapled-v1)
        digest="$(jq -er --arg n "$name" '.dmgs[] | select(.name == $n) | .sha256' <<<"$plan")"
        r2_get "$prefix/stapled/$digest/$name" "$dir/$name" >/dev/null ;;
      legacy) r2_get "$prefix/$name" "$dir/$name" >/dev/null ;;
      *) return 1 ;;
    esac
  done < <(jq -r '.dmgs[].name' <<<"$plan")
  "$here/mac-verify.sh" "$dir" "$plan"
}

# A new immutable URL for each stapled image, including upgrades from legacy pending builds.
restage_mac() {
  local channel="$1" dir="$2" expected pending prefix name file out etag
  check_channel "$channel"
  out="$(mktemp)"
  etag="$(r2_get "desktop/$channel/mac-pending.json" "$out")"
  pending="$(jq -ce . "$out")"
  expected="$(mac_plan "$channel" "$pending")"
  [ -n "$etag" ] && [ "$(jq -r .snapshot <<<"$expected")" = "$3" ] &&
    [ "$(mac_pending "$channel")" = "$pending" ] || { log 'macOS staging changed'; return 1; }
  prefix="desktop/$channel/$(jq -r .version <<<"$pending")"
  local dmgs=("$dir"/*.dmg)
  [ "${#dmgs[@]}" -eq 2 ]
  for file in "${dmgs[@]}"; do
    [ -s "$file" ] && [ ! -L "$file" ] || return 1
    jq -e --arg n "${file##*/}" 'any(.dmgs[]; .name == $n)' <<<"$expected" >/dev/null
  done
  for file in "${dmgs[@]}"; do
    name="${file##*/}"
    local digest key
    digest="$(sha256sum "$file" | cut -d ' ' -f 1)"
    key="$prefix/stapled/$digest/$name"
    put "$file" "$key" "$IMMUTABLE"
    pending="$(jq -c --arg n "$name" --argjson b "$(file_bytes "$file")" \
      --arg s "$digest" --arg url "$PUBLIC_BASE/$key" \
      '.files |= map(if .name == $n then .bytes = $b | .sha256 = $s | .url = $url else . end)' <<<"$pending")"
  done
  jq -c '. + {stapled: true, storage: "stapled-v1"}' <<<"$pending" >"$out"
  put_if "$out" "desktop/$channel/mac-pending.json" "$REVALIDATE" "$etag"
  cat "$out"
  rm -f "$out"
}

merge_mac() {
  # <current latest-mac.json> <out> <pending json>
  local have want
  want="$(jq -r .version <<<"$3")"
  if [ -s "$1" ]; then
    have="$(jq -r '.version // ""' "$1")"
    if [ "$have" = "$want" ] || version_newer "$have" "$want"; then
      log "latest-mac.json already names $have"
      return 10
    fi
  fi
  jq -c --arg at "$(now_utc)" '{version, commit, tag, signed, publishedAt: $at, files}' <<<"$3" >"$2"
}

# Reconcile also reaches here after an interrupted promotion. Only stapled-v1 retries without staged/.
cleanup_staged() (
  local channel="$1" base="desktop/$1" tmp pending plan version name staged
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  r2_get "$base/mac-pending.json" "$tmp/pending" >/dev/null || return 0
  pending="$(jq -cse 'select(length == 1) | .[0] | select(.storage == "stapled-v1" and .failed != true)' "$tmp/pending")" || return 0
  plan="$(mac_plan "$channel" "$pending")"
  version="$(jq -er .version <<<"$plan")"
  if ! staged="$(r2_list "$base/$version/staged/")"; then
    log "::warning::could not list $base/$version/staged/"
    return 0
  fi
  [ -n "$staged" ] || return 0
  for name in latest-mac.json latest.json; do
    r2_get "$base/$name" "$tmp/$name" >/dev/null || return 0
  done
  jq -es --argjson p "$pending" --arg mark "$MAC_MARK" '
    length == 2 and .[0].version == $p.version and .[0].commit == $p.commit
    and .[0].files == $p.files and .[1].macVersion == $p.version
    and (.[1].version | type == "string" and test("^[0-9][0-9A-Za-z.+-]*\\z"))
    and .[0].signed == true and .[1].macSigned == true
    and ([.[1].files[] | select(.name | contains($mark))] == $p.files)
  ' "$tmp/latest-mac.json" "$tmp/latest.json" >/dev/null || return 0
  for name in latest-mac.json latest.json; do
    verify_public "$base/$name" "$(file_bytes "$tmp/$name")"
  done
  download_mac "$channel" "$tmp/dmgs" "$pending" "$plan"
  while read -r name; do
    r2_delete "$base/$version/staged/$name.enc" || log "::warning::could not prune staged $name"
  done < <(jq -r '.dmgs[].name' <<<"$plan")
)

promote_mac() {
  local channel="$1" pending offered
  check_channel "$channel"
  offered="$(referenced_versions "desktop/$channel")" || offered=""
  pending="$(mac_pending "$channel")"
  if [ "$#" -eq 2 ]; then
    [ -n "$pending" ] && [ "$pending" = "$2" ] || return 1
    jq -e '.storage == "stapled-v1" and .stapled == true' <<<"$pending" >/dev/null
  fi
  if [ -n "$pending" ]; then
    log "promote macOS $(jq -r .version <<<"$pending")"
    update_json "desktop/$channel/latest-mac.json" "$REVALIDATE" merge_mac "$pending"
  fi
  write_latest "$channel"
  cleanup_staged "$channel"
  prune_versions "desktop/$channel" "$(jq -r '.version // empty' <<<"$pending")" "$offered"
}

fail_mac() {
  local channel="$1" pending out
  pending="$(mac_pending "$channel")"
  [ -n "$pending" ] || return 0
  out="$(mktemp)"
  jq -c '. + {failed: true}' <<<"$pending" >"$out"
  put "$out" "desktop/$channel/mac-pending.json" "$REVALIDATE"
  rm -f "$out"
}

publish_android() {
  local version="$1" code="$2" cert="$3" apk="$4" name prefix manifest sha bytes sidecar
  # Keep one directory per marketing version for prune_versions.
  local suffix=''
  [[ "$code" =~ ^[1-9][0-9]*$ ]] || return 1
  if (( code % 100 != 0 )); then suffix="-$code"; fi
  name="apimes-studio-android-$version$suffix.apk"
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
    "$(json_string "$(now_utc)")" >"$manifest"
  put "$manifest" android/latest.json "$REVALIDATE"
  rm -f "$manifest" "$sidecar"
  prune_versions android "$version"
}

usage() { log "usage: $1"; exit 2; }

if [ "${1:-}" = nightly-release ]; then
  shift
  refresh_nightly "$@"
  exit 0
fi

: "${R2_ENDPOINT:?}" "${R2_BUCKET:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"
case "${1:-}" in
  desktop) shift; [ "$#" -eq 4 ] || usage 'desktop <channel> <version> <commit> <dir>'; publish_desktop "$@" ;;
  desktop-mac) shift; [ "$#" -eq 4 ] || usage 'desktop-mac <channel> <version> <commit> <dir>'; publish_desktop_mac "$@" ;;
  mac-pending) shift; [ "$#" -eq 1 ] || usage 'mac-pending <channel>'; mac_pending "$@" ;;
  mac-plan) shift; mac_plan "$@" ;;
  mac-fetch) shift; fetch_mac "$@" ;;
  mac-restage) shift; [ "$#" -eq 3 ] || usage 'mac-restage <channel> <dir> <snapshot>'; restage_mac "$@" ;;
  mac-promote) shift; [ "$#" -eq 2 ] || usage 'mac-promote <channel> <pending>'; promote_mac "$@" ;;
  mac-fail) shift; [ "$#" -eq 1 ] || usage 'mac-fail <channel>'; fail_mac "$@" ;;
  reconcile) shift; [ "$#" -eq 1 ] || usage 'reconcile <channel>'; check_channel "$1"; write_latest "$1"; cleanup_staged "$1" ;;
  # Ops: prune one channel by hand, e.g. `DRY_RUN=1 ... prune desktop/nightly 0.0.0-nightly.78`.
  prune) shift; [ "$#" -eq 2 ] || usage 'prune <desktop/<channel>|android> <current version>'; prune_versions "$@" ;;
  android) shift; [ "$#" -eq 4 ] || usage 'android <version> <code> <cert sha256> <apk>'; publish_android "$@" ;;
  *) usage 'publish-download-site.sh desktop | desktop-mac | mac-pending | mac-restage | mac-promote | mac-fail | reconcile | prune | android' ;;
esac
