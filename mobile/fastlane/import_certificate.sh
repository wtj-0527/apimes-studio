#!/bin/bash
set -euo pipefail
KEYCHAIN_PATH="${IOS_RELEASE_ROOT:-$RUNNER_TEMP}/apimes-signing.keychain-db"
umask 077
if [[ -n "${IOS_RELEASE_ROOT:-}" ]]; then
  [[ "$HOME" == "$IOS_RELEASE_ROOT" && "$CFFIXED_USER_HOME" == "$HOME" ]]
  security list-keychains -d user > "$HOME/search-list.tmp"
  mv "$HOME/search-list.tmp" "$HOME/search-list"
fi
KEYCHAIN_PASSWORD="$(openssl rand -base64 24)"
CERT_PATH="${IOS_RELEASE_ROOT:-$RUNNER_TEMP}/apimes-dist-cert.p12"

printf %s "$IOS_DIST_CERT_P12" | base64 --decode > "$CERT_PATH"

security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH"
security set-keychain-settings -lut 21600 "$KEYCHAIN_PATH"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH"
security import "$CERT_PATH" -P "$IOS_DIST_CERT_PASSWORD" \
  -A -t cert -f pkcs12 -k "$KEYCHAIN_PATH"
# Allow codesign/xcodebuild to use the key without an interactive prompt.
security set-key-partition-list -S apple-tool:,apple: \
  -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN_PATH" >/dev/null
# Put our keychain in the search list so xcodebuild can find the identity.
if [[ -n "${IOS_RELEASE_ROOT:-}" ]]; then
  security list-keychains -d user -s "$KEYCHAIN_PATH"
  security list-keychains -d user | grep -F apimes-signing.keychain-db >/dev/null
else
  security list-keychains -d user -s "$KEYCHAIN_PATH" login.keychain-db
fi
rm -f "$CERT_PATH"
