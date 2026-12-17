#!/usr/bin/env bash
set -euo pipefail
mount="$(mktemp -d)"
trap 'hdiutil detach "$mount" && rmdir "$mount"' EXIT
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$1"
app="$mount/APIMes Studio.app"
codesign --verify --deep --strict -R="anchor apple generic and identifier \"com.apimes.studio\" and certificate leaf[subject.OU] = \"${APPLE_TEAM_ID:?}\"" "$app"
[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$2" ]
arch="$3"
if [ "$arch" = x64 ]; then arch=x86_64; fi
[ "$(lipo -archs "$app/Contents/MacOS/APIMes Studio")" = "$arch" ]
