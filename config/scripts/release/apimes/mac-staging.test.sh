#!/usr/bin/env bash
set -euo pipefail
export TMPDIR
TMPDIR="$(mktemp -d /tmp/mac-stage.XXXXXX)"
trap 'rm -rf "$TMPDIR"' EXIT
export R2_ENDPOINT=https://offline.invalid R2_BUCKET=test R2_ACCESS_KEY_ID=test R2_SECRET_ACCESS_KEY=test
site="$(cd "$(dirname "$0")" && pwd)/publish-download-site.sh"
cd "$TMPDIR"
export PATH="$TMPDIR:$PATH"
cat >curl <<'CURL'
#!/usr/bin/env bash
set -eu
headers='' upload='' sig=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --dump-header) headers="$2" ;;
    --output) output="$2" ;;
    --aws-sigv4) sig="$2" ;;
    --upload-file) upload="$2" ;;
    --head) head=true ;;
    --location) exit 1 ;;
  esac
  shift
done
if [[ "$1" == https://download.apimes.com/* ]]; then
  [ "${head:-}" = true ]
  file="${1#https://download.apimes.com/}"
  echo "Content-Length: $(wc -c <"${file%%\?*}" | tr -d ' ')"
  exit
fi
[ "$sig" = aws:amz:auto:s3 ] && [[ "$1" == https://offline.invalid/test/* ]] || exit 1
file="${1#https://offline.invalid/test/}"
if [ -n "$upload" ]; then
  mkdir -p "$(dirname "$file")"
  cp "$upload" "$file"
  echo 200
elif [ -f "$file" ]; then
  echo 'ETag: "test"' >"$headers"
  cp "$file" "$output"
  echo 200
else
  echo 404
fi
CURL
chmod +x curl
reject() {
  if "$@" 2>/dev/null; then echo "unexpected success: $1" >&2; exit 1; fi
}
v=0.0.2-nightly.232
base=desktop/nightly/$v
arm=apimes-studio-$v-macos-arm64.dmg
intel=apimes-studio-$v-macos-x64.dmg
mkdir dist
printf abc >"dist/$arm"
printf xyz >"dist/$intel"
jq -n --arg a "$arm" --arg b "$intel" '[
  {name:$a,id:"12345678-1234-1234-1234-123456789abc"},
  {name:$b,id:"12345678-1234-1234-1234-123456789abd"}]' >dist/notary.json
MAC_SIGNED=true "$site" desktop-mac nightly "$v" abcdef123456 dist
pending=desktop/nightly/mac-pending.json
snapshot() { "$site" mac-plan nightly "$(cat "$pending")" | jq -er .snapshot; }
sealed="$(snapshot)"
[ ! -e "$base/$arm" ]
"$site" mac-fetch nightly recovered "$sealed"
cmp "dist/$arm" "recovered/$arm"
cmp "dist/$intel" "recovered/$intel"
R2_SECRET_ACCESS_KEY=rotated reject "$site" mac-fetch nightly rotated "$sealed"
plan="$("$site" mac-plan nightly "$(cat "$pending")")"
verify="$(dirname "$site")/mac-verify.sh"
"$verify" recovered "$plan"
cp "dist/$intel" "recovered/$arm"
reject "$verify" recovered "$plan"
printf x >>"$base/staged/$arm.enc"
reject "$site" mac-fetch nightly corrupted "$sealed"

# Legacy submissions had public URLs and no storage marker.
jq -c 'del(.storage)' "$pending" >legacy
cp legacy "$pending"
cp dist/*.dmg "$base/"
old="$(snapshot)"
reject "$site" mac-fetch nightly stale "$sealed"
reject "$site" mac-plan stable "$(cat legacy)"
reject "$site" mac-plan nightly "$(jq 'del(.files[1])' legacy)"
reject "$site" mac-plan nightly "$(jq '.files[0].url = "https://wrong.invalid"' legacy)"
printf xyz >"$base/$arm"
reject "$site" mac-fetch nightly swapped "$old"
cp "dist/$arm" "$base/"
"$site" mac-fetch nightly accepted "$old"
printf ticket >>"accepted/$arm"
printf ticket >>"accepted/$intel"
reject "$site" mac-restage nightly accepted "$sealed"
"$site" mac-restage nightly accepted "$old" >final
cmp final "$pending"
jq -e 'all(.files[]; . as $f | .url | endswith("/stapled/" + $f.sha256 + "/" + $f.name))' final >/dev/null
"$site" mac-fetch nightly verified "$(snapshot)"
cmp "accepted/$arm" "verified/$arm"
cmp "accepted/$intel" "verified/$intel"
cmp "dist/$arm" "$base/$arm"
