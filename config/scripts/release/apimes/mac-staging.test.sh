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
headers='' upload='' sig='' condition=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --dump-header) headers="$2" ;;
    --output) output="$2" ;;
    --aws-sigv4) sig="$2" ;;
    --upload-file) upload="$2" ;;
    -H) case "$2" in If-*) condition="$2" ;; esac ;;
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
  if [ "$condition" = 'If-None-Match: *' ] && [ -f "$file" ]; then echo 412; exit; fi
  if [ -f fail-upload ] && [ "$file" = "$(cat fail-upload)" ]; then echo 500; exit; fi
  mkdir -p "$(dirname "$file")"
  if [[ "$file" == */latest-mac.yml ]]; then
    test -s "$(dirname "$file")/update-macos-arm64.zip"
  fi
  cp "$upload" "$file"
  if [ -f lost-response ] && [ "$file" = "$(cat lost-response)" ]; then
    rm lost-response
    echo 412
    exit
  fi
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
v=0.0.3-nightly.232
base=desktop/nightly/$v
arm=apimes-studio-$v-macos-arm64.dmg
intel=apimes-studio-$v-macos-x64.dmg
mkdir dist
printf abc >"dist/$arm"
printf xyz >"dist/$intel"
jq -n --arg a "$arm" --arg b "$intel" '[
  {name:$a,id:"12345678-1234-1234-1234-123456789abc"},
  {name:$b,id:"12345678-1234-1234-1234-123456789abd"}]' >dist/notary.json
export GITHUB_RUN_ID=50006190250 GITHUB_SHA=9e1e4049102c9bc026ab28c9217fa1d6978e5982
export MAC_ARTIFACT_ID=17095826474 MAC_ARTIFACT_DIGEST=52dbbf2d3384bdf9748d2c90ecee2292f7cca0359a1e02d1c22fb82bbd0fe6dc
mkdir -p desktop/nightly dist/updater
printf '{"version":"%s","commit":"9e1e4049102c"}' "$v" >desktop/nightly/latest.json
printf abc >dist/updater/update-macos-arm64.zip
printf 'version: %s\nfiles:\n  - url: update-macos-arm64.zip\n' "$v" >dist/updater/latest-mac.yml
reject "$site" desktop-mac nightly "$v" 000000000000 dist
reject "$site" desktop-mac nightly 0.0.3-nightly.231 9e1e4049102c dist
MAC_SIGNED=true "$site" desktop-mac nightly "$v" 9e1e4049102c dist
pending=desktop/nightly/mac-pending.json
snapshot() { "$site" mac-plan nightly "$(cat "$pending")" | jq -er .snapshot; }
cat >gh <<'GH'
#!/usr/bin/env bash
set -eu
case "$2" in
  repos/wtj-0527/apimes-studio/actions/runs/50006190250) cat run.json ;;
  repos/wtj-0527/apimes-studio/actions/artifacts/17095826474) cat artifact.json ;;
  *) exit 1 ;;
esac
GH
chmod +x gh
jq -n --arg sha "$GITHUB_SHA" '
  {id:1481555741, full_name:"wtj-0527/apimes-studio"} as $repo |
  {repository:$repo, head_repository:$repo, id:50006190250, workflow_id:439951974,
   path:".github/workflows/apimes-release.yml", head_sha:$sha, run_number:232,
   head_branch:"main", event:"push", status:"completed", conclusion:"success"}' >run.json
jq -n --arg sha "$GITHUB_SHA" --arg digest "$MAC_ARTIFACT_DIGEST" '
  {name:"apimes-studio-macos", id:17095826474, expired:false,
   expires_at:"2099-01-01T00:00:00Z", digest:("sha256:" + $digest),
   workflow_run:{id:50006190250, head_sha:$sha, head_branch:"main",
     repository_id:1481555741, head_repository_id:1481555741}}' >valid.json
cp valid.json artifact.json
resolve="$(dirname "$site")/mac-source.sh"
record="$(cat "$pending")"
[ "$("$resolve" "$record" nightly)" = '{"run":"50006190250","artifact":"17095826474"}' ]
for change in '.expired=true' '.expires_at="2000-01-01T00:00:00Z"' '.id=17100310580' \
  '.workflow_run.id=50016849342' '.workflow_run.head_repository_id=1' '.digest="sha256:wrong"'; do
  jq "$change" valid.json >artifact.json
  reject "$resolve" "$record" nightly
done
cp valid.json artifact.json
reject "$resolve" "$(jq '.commit="6c4856bbbdfb"' "$pending")" nightly
reject "$resolve" "$(jq '.version="0.0.3-nightly.234"' "$pending")" nightly
reject "$resolve" "$(jq 'del(.source)' "$pending")" nightly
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
jq -c 'del(.storage,.source)' "$pending" >legacy
cp legacy "$pending"
[ "$("$resolve" "$(cat legacy)" nightly)" = '{"run":"50006190250","artifact":"17095826474"}' ]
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

# A lost response can make the next conditional write see the upload that just succeeded.
for channel in stable nightly; do
  v=0.0.4
  if [ "$channel" = nightly ]; then v=$v-nightly.300; fi
  exe=apimes-studio-$v-windows-x64-setup.exe
  mkdir -p "$channel/updater"
  echo original >"$channel/$exe"
  echo "version: $v" >"$channel/updater/latest.yml"
  echo "desktop/$channel/$v/latest.yml" >fail-upload
  reject "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  cmp "$channel/$exe" "desktop/$channel/$v/$exe"
  rm fail-upload
  reject "$site" desktop "$channel" "$v" bbbbbbbbbbbb "$channel"
  echo changed >"$channel/updater/latest.yml"
  reject "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  [ ! -e "desktop/$channel/$v/latest.yml" ]
  echo "version: $v" >"$channel/updater/latest.yml"
  echo "desktop/$channel/latest.json" >lost-response
  "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  [ ! -e lost-response ]
  cp -R "desktop/$channel" "before-$channel"
  "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  reject "$site" desktop "$channel" "$v" bbbbbbbbbbbb "$channel"
  echo modified >"$channel/$exe"
  reject "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  diff -r "before-$channel" "desktop/$channel"
done
echo 'mac staging: ok'
