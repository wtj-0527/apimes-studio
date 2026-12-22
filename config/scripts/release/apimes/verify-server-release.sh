#!/usr/bin/env bash
set -euo pipefail
cd "$1"
version=${2:?missing release version}
sums=apimes-studio-server-sha256sums.txt
pending=$(mktemp)
trap 'rm -f "$pending"' EXIT
printf '# version %s\n' "$version" > "$pending"
for arch in x64 arm64; do
  root="apimes-studio-server-$version-linux-$arch"
  archive="apimes-studio-server-linux-$arch.tar.gz"
  actual=$(sha256sum "$archive")
  [[ "$actual" == "$(cat "$archive.sha256")" ]] || { echo "Invalid digest for $archive" >&2; exit 1; }
  marker=$(tar -xOzf "$archive" "$root/VERSION")
  slot=$(tar -xOzf "$archive" "$root/apimes-studiod/.version")
  [[ "$slot" =~ ^[0-9]+\.[0-9]+\.[0-9]+\+[a-f0-9]{12}$ ]]
  package=$(tar -xOzf "$archive" "$root/apimes-studiod/out/package.json")
  [[ "$(node -p 'JSON.parse(process.argv[1]).version' "$package")" == "$version" ]]
  grep -Fxq "orca $version" <<< "$marker"
  grep -Fxq "orcad $slot" <<< "$marker"
  grep -Fxq "target linux-$arch-glibc" <<< "$marker"
  printf '%s\n' "$actual" >> "$pending"
done
sha256sum -c "$pending"
mv "$pending" "$sums"
