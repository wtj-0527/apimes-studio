#!/bin/bash
set -eu
root=${IOS_RELEASE_ROOT:?}
[[ "$root" == "${RUNNER_TEMP:?}"/ios-release.???????? && "$HOME" == "$root" && "$CFFIXED_USER_HOME" == "$root" ]]
[[ -d "$root" && ! -L "$root" ]]

status=0
if [[ -f "$root/search-list" ]]; then
  ruby -rshellwords -e '
    paths = Shellwords.split(File.read(ARGV.fetch(0)))
    exec "/usr/bin/security", "list-keychains", "-d", "user", "-s", *paths
  ' "$root/search-list" || status=1
  if [[ -f "$root/apimes-signing.keychain-db" ]]; then
    security delete-keychain "$root/apimes-signing.keychain-db" || status=1
  fi
  security list-keychains -d user > "$root/restored" && cmp "$root/search-list" "$root/restored" || status=1
fi
rm -rf -- "$root"
exit "$status"
