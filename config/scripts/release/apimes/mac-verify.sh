#!/usr/bin/env bash
set -euo pipefail
dir="$1"
plan="$2"
images=("$dir"/*.dmg)
[ "${#images[@]}" -eq 2 ]
for arch in arm64 x64; do
  name="apimes-studio-$(jq -er .version <<<"$plan")-macos-$arch.dmg"
  entry="$(jq -ce --arg name "$name" '.dmgs[] | select(.name == $name)' <<<"$plan")"
  file="$dir/$name"
  [ -f "$file" ] && [ ! -L "$file" ] || exit 1
  [ "$(wc -c <"$file")" -eq "$(jq -r .bytes <<<"$entry")" ]
  [ "$(shasum -a 256 "$file" | cut -d ' ' -f 1)" = "$(jq -r .sha256 <<<"$entry")" ]
done
