#!/usr/bin/env bash
# Shared by the Linux publish and notarization jobs, across all assets and steps.
: "${UPLOAD_DEADLINE:=$(( $(date +%s) + 600 ))}"

upload_gh() {
  local remaining=$((UPLOAD_DEADLINE - $(date +%s)))
  (( remaining > 0 )) || { echo 'Release upload deadline reached' >&2; return 1; }
  timeout -k 5 "$remaining" gh "$@"
}

release_assets() {
  local id
  id="$(upload_gh release view "$1" --json databaseId --jq .databaseId)" || return 1
  upload_gh api --paginate "repos/${GH_REPO:-wtj-0527/apimes-studio}/releases/$id/assets?per_page=100" | jq -se 'add | arrays'
}

transient_upload() {
  local http='HTTP(/[0-9.]+)? ([0-9]{3})([^0-9]|$)'
  if [[ "$1" =~ $http ]]; then
    [[ "${BASH_REMATCH[2]}" =~ ^(408|429|5[0-9]{2})$ ]]
  else
    grep -Eiq 'connection (reset|refused|timed out)|i/o timeout|TLS handshake timeout|context deadline exceeded|temporary failure in name resolution|no such host|network is unreachable|broken pipe|(^|[[:space:]])EOF([[:space:]]|$)|http2: stream closed' <<<"$1"
  fi
}

delete_release_asset() {
  local error
  if ! error="$(upload_gh api --method DELETE "$1" 2>&1 >/dev/null)"; then
    [[ "$error" =~ HTTP(/[0-9.]+)?[[:space:]]404([^0-9]|$) ]] && return 0
    echo "$error" >&2
    return 1
  fi
}

# The inventory can predate a completed upload. Recheck the exact ID under the writer lock.
resolve_incomplete_asset() {
  local asset="$1" id endpoint current
  id="$(jq -er '.id | numbers' <<<"$asset")" || return 1
  endpoint="repos/${GH_REPO:-wtj-0527/apimes-studio}/releases/assets/$id"
  current="$(upload_gh api "$endpoint")" || return 1
  jq -e --argjson old "$asset" '.id == $old.id and .name == $old.name and (.state | strings | length > 0)' \
    <<<"$current" >/dev/null || return 1
  if jq -e '.state == "uploaded"' <<<"$current" >/dev/null; then
    echo "$current"
  else
    echo "Removing incomplete release asset $id" >&2
    delete_release_asset "$endpoint"
  fi
}

# Only the rolling checksums and server archives can replace existing assets.
upload_release() {
  local tag="$1" mode="$2" assets="$3" attempt file name asset digest error status delay
  shift 3
  local args=("$tag") pending=()
  if [[ "$mode" == rolling ]]; then args+=(--clobber); fi
  for attempt in 1 2 3; do
    pending=()
    for file in "$@"; do
      name="${file##*/}"
      asset="$(jq -c --arg n "$name" '.[] | select(.name == $n)' <<<"$assets")" || return 1
      if [[ -n "$asset" ]] && jq -e '.state != "uploaded"' <<<"$asset" >/dev/null; then
        asset="$(resolve_incomplete_asset "$asset")" || return 1
      fi
      if [[ -n "$asset" ]]; then
        digest="$(sha256sum "$file" | cut -d ' ' -f 1)" || return 1
        if jq -e --arg sha "sha256:$digest" --argjson size "$(wc -c <"$file")" \
          '.state == "uploaded" and .size == $size and .digest == $sha' <<<"$asset" >/dev/null; then
          continue
        fi
        if [[ "$mode" != rolling ]]; then
          echo "Refusing to replace uploaded asset with mismatched size or SHA-256: $tag/$name" >&2
          return 1
        fi
      fi
      pending+=("$file")
    done
    (( ${#pending[@]} )) || return 0
    if error="$(upload_gh release upload "${args[@]}" "${pending[@]}" 2>&1)"; then
      return 0
    else
      status=$?
    fi
    echo "$error" >&2
    if (( attempt == 3 )) || ! transient_upload "$error"; then return "$status"; fi
    delay=$((attempt * 5))
    (( $(date +%s) + delay < UPLOAD_DEADLINE )) || return "$status"
    echo "Retrying $tag upload in ${delay}s (attempt $((attempt + 1))/3)" >&2
    sleep "$delay"
    assets="$(release_assets "$tag")" || return 1
    set -- "${pending[@]}"
  done
}

publish_stable_release() {
  local tag="$1" sha="$2" title="$3" notes="$4" matches state target ref inventory
  shift 4
  # The tag endpoint omits drafts. Look across all pages before choosing a release.
  matches="$(upload_gh api --paginate "repos/$GH_REPO/releases?per_page=100" |
    jq -se --arg tag "$tag" 'add | arrays | map(select(.tag_name == $tag))')" || return 1
  state="$(jq -er --arg tag "$tag" '
    if length == 0 then "missing"
    elif length > 1 then error("Multiple releases found for " + $tag)
    elif .[0].draft == true then "draft"
    elif .[0].draft == false then "published"
    else error("Unknown release state for " + $tag) end' <<<"$matches")" || return 1

  # A dispatch may not have a tag until publication. A tag push already has one.
  ref="$(upload_gh api "repos/$GH_REPO/git/matching-refs/tags/$tag" |
    jq -er --arg ref "refs/tags/$tag" 'map(select(.ref == $ref)) | length')" || return 1
  if [[ "$state" == draft ]]; then
    target="$(jq -r '.[0].target_commitish' <<<"$matches")"
    if [[ "$target" != "$sha" ]]; then
      echo "Draft $tag targets $target, expected $sha" >&2
      return 1
    fi
  fi
  if [[ "$ref" != 0 || "$state" == published ]]; then
    target="$(upload_gh api "repos/$GH_REPO/commits/refs/tags/$tag" --jq .sha)" || return 1
    if [[ "$target" != "$sha" ]]; then
      echo "Tag $tag targets $target, expected $sha" >&2
      return 1
    fi
  fi
  if [[ "$state" == missing ]]; then
    upload_gh release create "$tag" --draft --target "$sha" --title "$title" --notes-file "$notes" || return 1
  fi
  inventory="$(release_assets "$tag")" || return 1
  upload_release "$tag" immutable "$inventory" "$@" || return 1
  if [[ "$state" != published ]]; then
    upload_gh release edit "$tag" --draft=false
  fi
}
