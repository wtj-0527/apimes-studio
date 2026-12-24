#!/usr/bin/env bash
# APIMes fork layer (docs/apimes/FORK.md, "Desktop releases"): lists a notarized (and stapled) macOS
# build and attaches its dmgs to the GitHub release for the same build.
#
# Usage: mac-finish.sh <stable|nightly> <mac-pending.json content>
# Environment: the R2_* variables of publish-download-site.sh, GH_TOKEN and GH_REPO.

set -euo pipefail

channel="$1"
pending="$2"
here="$(cd "$(dirname "$0")" && pwd)"

site="$here/publish-download-site.sh"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
jq -e '.storage == "stapled-v1" and .stapled == true' <<<"$pending" >/dev/null
snapshot="$("$site" mac-plan "$channel" "$pending" | jq -er .snapshot)"
"$site" mac-fetch "$channel" "$dir/dmgs" "$snapshot"
"$site" mac-promote "$channel" "$pending"
tag="$(jq -r '.tag // empty' <<<"$pending")"
if [ "$channel" = nightly ]; then
  [ "$tag" = apimes-nightly ] || exit 0
  version="$(jq -er .version <<<"$pending")"
  assets="$(gh release view "$tag" --json assets)"
  jq -e --arg prefix "apimes-studio-$version-" '
    any(.assets[].name; . == ($prefix + "windows-x64-setup.exe") or . == ($prefix + "linux-x86_64.AppImage"))
  ' <<<"$assets" >/dev/null || exit 0
else
  commit="$(jq -r .commit <<<"$pending")"
  target="$(gh release view "$tag" --json targetCommitish --jq .targetCommitish 2>/dev/null || true)"
  [ -n "$tag" ] && [ -n "$target" ] && [[ "$target" == "$commit"* ]] || exit 0
fi
source "$here/release-upload.sh"
inventory="$(release_assets "$tag")"
upload_release "$tag" immutable "$inventory" "$dir/dmgs"/*.dmg
