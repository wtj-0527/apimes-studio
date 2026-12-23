#!/usr/bin/env bash
# APIMes fork layer (docs/apimes/FORK.md, "Desktop releases"): lists a notarized (and stapled) macOS
# build and attaches its dmgs to the GitHub release built from the same commit.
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
tag="$(jq -r '.tag // empty' <<<"$pending")"
commit="$(jq -r .commit <<<"$pending")"
if [ -n "$(jq -r '.folder // empty' <<<"$pending")" ]; then
  # A re-release moved the tag, which a release's targetCommitish need not follow. Its dmgs are
  # attached first: once it is listed, a re-run no longer finds it pending.
  target="$(gh api "repos/$GH_REPO/commits/$tag" --jq .sha)"
  if [[ "$target" == "$commit"* ]]; then gh release upload "$tag" "$dir/dmgs"/*.dmg --clobber; fi
  "$site" mac-promote "$channel" "$pending"
  exit
fi
"$site" mac-promote "$channel" "$pending"
# Only the release built from this commit gets the dmgs (the rolling nightly moves on).
target="$(gh release view "$tag" --json targetCommitish --jq .targetCommitish 2>/dev/null || true)"
if [ -n "$tag" ] && [ -n "$target" ] && [[ "$target" == "$commit"* ]]; then
  gh release upload "$tag" "$dir/dmgs"/*.dmg --clobber
fi
