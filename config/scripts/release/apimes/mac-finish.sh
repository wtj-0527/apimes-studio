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

"$here/publish-download-site.sh" mac-promote "$channel"
tag="$(jq -r '.tag // empty' <<<"$pending")"
commit="$(jq -r .commit <<<"$pending")"
# Only the release built from this commit gets the dmgs (the rolling nightly moves on).
target="$(gh release view "$tag" --json targetCommitish --jq .targetCommitish 2>/dev/null || true)"
if [ -n "$tag" ] && [ -n "$target" ] && [[ "$target" == "$commit"* ]]; then
  dir="$(mktemp -d)"
  jq -r '.files[] | select(.name | endswith(".dmg")) | .url' <<<"$pending" | while read -r url; do
    curl --silent --show-error --fail --retry 5 --retry-all-errors --location \
      --output "$dir/${url##*/}" "$url"
  done
  gh release upload "$tag" "$dir"/*.dmg --clobber
  rm -rf "$dir"
fi
