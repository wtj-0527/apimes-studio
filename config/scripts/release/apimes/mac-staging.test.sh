#!/usr/bin/env bash
set -euo pipefail
unset GH_TOKEN APIMES_NIGHTLY_GITHUB
export TMPDIR
TMPDIR="$(mktemp -d /tmp/mac-stage.XXXXXX)"
trap 'rm -rf "$TMPDIR"' EXIT
export R2_ENDPOINT=https://offline.invalid R2_BUCKET=test R2_ACCESS_KEY_ID=test R2_SECRET_ACCESS_KEY=test
site="$(cd "$(dirname "$0")" && pwd)/publish-download-site.sh"
sed -n 's|.*uri.path wildcard "\(/desktop/nightly/[^"]*\)".*|\1|p' \
  "$(dirname "$site")/../../../../docs/apimes/FORK.md" >"$TMPDIR/redirects"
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
    prefix=*) prefix="${1#prefix=}" ;;
    delimiter=/) folders=true ;;
    DELETE) delete=true ;;
    --head) head=true ;;
    --location) follow=true ;;
  esac
  shift
done
if [[ "$1" == https://download.apimes.com/* ]]; then
  file="${1#https://download.apimes.com/}"
  redirected=false
  while read -r pattern; do
    if [[ "/${file%%\?*}" == $pattern ]]; then redirected=true; break; fi
  done <"$TMPDIR/redirects"
  if [ "${follow:-}" = true ]; then
    [ "$redirected" = true ] || { echo "404 $file" >&2; exit 22; }
    name="${file##*/}"
    if [[ "$file" = */runtime/* ]]; then
      version="${file#desktop/nightly/}"
      name="apimes-studio-${version%%/*}-${name#apimes-studio-}"
    fi
    cp "assets/$name" "$output"
    if [ "$name" = "${CORRUPT:-}" ]; then printf broken! >"$output"; fi
    echo 2
    exit
  fi
  if [ "${APIMES_NIGHTLY_GITHUB:-}" = true ] && [ "$redirected" = true ]; then exit 22; fi
  [ "${head:-}" = true ]
  echo "Content-Length: $(wc -c <"${file%%\?*}" | tr -d ' ')"
  exit
fi
if [ "$1" = https://offline.invalid/test ]; then
  [ -d "$prefix" ] || exit 0
  if [ "${folders:-}" = true ]; then
    for dir in "$prefix"*/; do
      if [ -d "$dir" ]; then echo "<Prefix>$dir</Prefix>"; fi
    done
  else
    find "${prefix%/}" -type f | sed 's|.*|<Key>&</Key>|'
  fi
  exit 0
fi
[ "$sig" = aws:amz:auto:s3 ] && [[ "$1" == https://offline.invalid/test/* ]] || exit 1
file="${1#https://offline.invalid/test/}"
if [ "${delete:-}" = true ]; then
  [ "$file" != "${FAIL_DELETE:-}" ] || exit 22
  rm -f "$file"
elif [ "$file" = "${FAIL_GET:-}" ]; then
  echo 503
elif [ -n "$upload" ]; then
  if [ -f fail-upload ] && [ "$file" = "$(cat fail-upload)" ]; then exit 22; fi
  mkdir -p "$(dirname "$file")"
  if [[ "$file" == */latest-mac.yml ]] && grep -qxF "version: $(basename "$(dirname "$file")")" "$upload"; then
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
for arch in arm64 x64; do
  printf abc >"dist/updater/update-macos-$arch.zip"
  echo map >"dist/updater/update-macos-$arch.zip.blockmap"
  echo map >"dist/updater/apimes-studio-$v-macos-$arch.dmg.blockmap"
done
printf 'version: %s\nfiles:\n  - url: update-macos-arm64.zip\n' "$v" >dist/updater/latest-mac.yml
reject "$site" desktop-mac nightly "$v" 000000000000 dist
reject "$site" desktop-mac nightly 0.0.3-nightly.231 9e1e4049102c dist
TAG=apimes-nightly MAC_SIGNED=true "$site" desktop-mac nightly "$v" 9e1e4049102c dist
pending=desktop/nightly/mac-pending.json
snapshot() { "$site" mac-plan nightly "$(cat "$pending")" | jq -er .snapshot; }
cat >gh <<'GH'
#!/usr/bin/env bash
set -eu
case "$2" in
  repos/*/releases/tags/apimes-nightly) echo 42 ;;
  repos/*/releases/assets/77) cat starter.json ;;
  repos/*/git/matching-refs/tags/stable)
    if [ -e stable-tag ]; then echo '[{"ref":"refs/tags/stable"}]'; else echo '[]'; fi ;;
  repos/*/commits/refs/tags/stable) cat stable-tag ;;
  create)
    jq -cn --arg tag "$3" --arg sha "$6" '{tag_name:$tag,target_commitish:$sha,draft:true}' >>releases ;;
  --paginate)
    if [[ "$3" == */releases\?per_page=100 ]]; then
      echo '[{"tag_name":"unrelated"}]'
      jq -s . releases
      exit 0
    fi
    if [ -f starter.json ]; then jq -s . starter.json; exit 0; fi
    if [ -f stale.json ]; then jq -s . stale.json; fi
    for asset in assets/*; do
      [ -f "$asset" ] || continue
      jq -n --arg name "${asset##*/}" --arg sha "$(shasum -a 256 "$asset" | cut -d ' ' -f 1)" \
        --argjson id "$(ls -i "$asset" | awk '{print $1}')" \
        --argjson size "$(wc -c <"$asset")" '{id:$id,name:$name,state:"uploaded",digest:("sha256:"+$sha),size:$size}'
    done | jq -s . ;;
  view)
    if [ "$5" = databaseId ]; then echo 42; exit 0; fi
    jq -n --arg name "$(cat title)" --args \
      '{name:$name, targetCommitish:"stale", assets:[$ARGS.positional[] | {name:ltrimstr("assets/")}]}' assets/* ;;
  --method)
    if [ "$3" = DELETE ]; then
      [[ "$4" == repos/*/releases/assets/* ]] || exit 1
      case "${4##*/}" in
        77) rm starter.json assets/installer ;;
        934560728) rm stale.json ;;
        78) touch gone; echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
        79) echo 'gh: Service Unavailable (HTTP 503)' >&2; exit 1 ;;
        *) rm "$(find assets -inum "${4##*/}")" ;;
      esac
      exit 0
    fi
    [ "${DENY:-}" != tag ] || exit 1
    echo "$6" >tag ;;
  edit)
    if [ "$3" = stable ]; then
      [ "$4" = --draft=false ] && [ ! -e stable-tag ] || exit 1
      jq -r .target_commitish releases >stable-tag
      jq -c '.draft=false | .target_commitish="main"' releases >edited
      mv edited releases
      exit 0
    fi
    if [ "$4" = --target ]; then
      [ "${DENY:-}" != target ] || exit 1
      echo "$5" >target
    else
      [ "${DENY:-}" != notes ] || exit 1
      echo "$6" >title
      cp "$8" published-notes
    fi ;;
  upload)
    if [ "$3" = stable ]; then
      [ ! -e "assets/$4" ] || exit 1
      if [ "${DENY:-}" = interrupt ]; then cp "$4" assets/; exit 1; fi
    fi
    [ "${DENY:-}" != upload ] || exit 1
    shift 3
    if [ -n "${FAULT:-}" ]; then
      echo attempt >>attempts
      case "$FAULT" in
        lost) cp "$1" assets/; echo 'unexpected EOF' >&2; exit 1 ;;
        partial)
          if [ "$(wc -l <attempts)" -eq 1 ]; then
            head -c 1 "$1" >assets/installer
            cp incomplete.json starter.json
            echo 'HTTP 502' >&2
            exit 1
          fi ;;
        denied) echo 'HTTP 403: upload timed out' >&2; exit 1 ;;
        exhausted) echo 'HTTP 429' >&2; exit 1 ;;
        timeout) if [ ! -s upload-408-seen ]; then echo yes >upload-408-seen; echo 'HTTP 408: Upload body timed out' >&2; exit 1; fi ;;
      esac
    fi
    if [ "$1" = installer ] && [ -e assets/installer ]; then exit 1; fi
    for file in "$@"; do
      if [ "$file" != --clobber ]; then cp "$file" assets/; fi
    done ;;
  repos/wtj-0527/apimes-studio/actions/runs/50006190250) cat run.json ;;
  repos/wtj-0527/apimes-studio/actions/artifacts/17095826474) cat artifact.json ;;
  *) exit 1 ;;
esac
GH
chmod +x gh
mkdir assets
export GH_REPO=wtj-0527/apimes-studio
echo previous >title
echo changes >notes
echo hashes >SHA256SUMS.txt
refresh() {
  env -u R2_ENDPOINT "$site" nightly-release "0.0.3-nightly.$1" "sha$1" "APIMes Studio 0.0.3-nightly.$1" notes SHA256SUMS.txt
}
source "$(dirname "$site")/release-upload.sh"
sleep() { :; }
retry_asset() {
  : >attempts
  rm -f assets/installer
  FAULT="$1" upload_release apimes-nightly immutable '[]' installer
}
echo installer >installer
retry_asset timeout
cmp installer assets/installer
[ "$(wc -l <attempts)" -eq 2 ]
retry_asset lost
cmp installer assets/installer
[ "$(wc -l <attempts)" -eq 1 ]
echo '{"id":77,"name":"installer","state":"starter","digest":null,"size":0}' >incomplete.json
retry_asset partial
cmp installer assets/installer
[ "$(wc -l <attempts)" -eq 2 ]
cp incomplete.json starter.json
: >assets/installer
upload_release apimes-nightly immutable "$(release_assets apimes-nightly)" installer
cmp installer assets/installer
echo different >assets/installer
reject upload_release apimes-nightly immutable "$(release_assets apimes-nightly)" installer
grep -qx different assets/installer
reject retry_asset denied
[ "$(wc -l <attempts)" -eq 1 ]
reject retry_asset exhausted
[ "$(wc -l <attempts)" -eq 3 ]
unset -f sleep
(
  mkdir stable-run
  cd stable-run
  mkdir assets
  : >releases
  echo first >one
  echo second >two
  stable() { publish_stable_release stable "$1" title notes one two; }
  DENY=interrupt reject stable commit
  jq -se 'length == 1 and .[0].draft' releases >/dev/null
  cmp one assets/one
  reject stable wrong
  [ ! -e assets/two ] && [ ! -e stable-tag ] || exit 1
  stable commit
  jq -se 'length == 1 and (.[0].draft | not)' releases >/dev/null
  cmp two assets/two
  rm assets/two
  reject stable wrong
  [ ! -e assets/two ]
  stable commit
  cmp two assets/two
  rm assets/two
  echo '{"tag_name":"stable","target_commitish":"commit","draft":true}' >>releases
  reject stable commit
  [ ! -e assets/two ]
  cmp one assets/one
)
DENY=tag refresh 230 >warning
grep -q '^::warning::' warning
test ! -e tag
cmp SHA256SUMS.txt assets/SHA256SUMS.txt
cmp notes published-notes
DENY=target refresh 231 >warning
grep -q '^::warning::' warning
grep -qx sha230 target
grep -qx 'APIMes Studio 0.0.3-nightly.231' title
DENY=notes refresh 232 >warning
grep -q '^::warning::' warning
DENY=upload reject refresh 233
echo setup >"assets/apimes-studio-$v-windows-x64-setup.exe"
echo stale >SHA256SUMS.txt
refresh 231
grep -qx sha=sha232 tag
grep -qx sha232 target
grep -qx hashes assets/SHA256SUMS.txt
refresh 229
grep -qx 'APIMes Studio 0.0.3-nightly.231' title
# Retry after the old publisher uploaded the dylib to GitHub and received a public 404.
mkdir bun
mac=apimes-studio-runtime-darwin-arm64
lib=$mac.libsqlite3.dylib
echo binary >"bun/$mac"
echo sqlite >"bun/$lib"
node "$(dirname "$site")/stage-bun-aot-runtime.mjs" bun dist/runtime
legacy_asset="assets/apimes-studio-$v-runtime-darwin-arm64.libsqlite3.dylib"
echo previous >"$legacy_asset"
echo extra >dist/runtime/$mac.extra
for attempt in 1 2; do
  APIMES_NIGHTLY_GITHUB=true GH_TOKEN=offline TAG=apimes-nightly MAC_SIGNED=true \
    "$site" desktop-mac nightly "$v" 9e1e4049102c dist
  grep -qx previous "$legacy_asset"
  for suffix in '' .sha256; do
    cmp "dist/runtime/$mac$suffix" "assets/apimes-studio-$v-runtime-darwin-arm64$suffix"
    cmp "dist/runtime/$lib$suffix" "$base/runtime/$lib$suffix"
  done
  cmp "dist/runtime/$mac.extra" "$base/runtime/$mac.extra"
done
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

cp "$pending" sealed.json
"$site" mac-fail nightly
"$site" reconcile nightly
test -s "$base/staged/$intel.enc"
cp sealed.json "$pending"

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

cp -R desktop saved
"$(dirname "$site")/mac-finish.sh" nightly "$(cat final)"
cmp "accepted/$arm" "assets/$arm"
cmp "accepted/$intel" "assets/$intel"
[ ! -e "$base/staged/$arm.enc" ]
[ ! -e "$base/staged/$intel.enc" ]
mv desktop promoted
mv saved desktop

echo desktop/nightly/latest.json >fail-upload
reject "$site" mac-promote nightly "$(cat final)"
rm fail-upload
test -s "$base/staged/$intel.enc"
image="$base/stapled/$(shasum -a 256 "accepted/$intel" | cut -d ' ' -f 1)/$intel"
printf broken >"$image"
reject "$site" reconcile nightly
test -s "$base/staged/$arm.enc"
cp "accepted/$intel" "$image"
"$site" reconcile nightly
"$site" reconcile nightly
[ ! -e "$base/staged/$arm.enc" ] && [ ! -e "$base/staged/$intel.enc" ] || exit 1
cmp "accepted/$intel" "$image"

# A lost response can make the next conditional write see the upload that just succeeded.
for channel in stable nightly; do
  v=0.0.4
  if [ "$channel" = nightly ]; then v=$v-nightly.300; fi
  exe=apimes-studio-$v-windows-x64-setup.exe
  mkdir -p "$channel/updater"
  if [ "$channel" = stable ]; then cp -R dist/runtime "$channel/"; fi
  echo original >"$channel/$exe"
  echo "version: $v" >"$channel/updater/latest.yml"
  echo "desktop/$channel/$v/latest.yml" >fail-upload
  reject "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  cmp "$channel/$exe" "desktop/$channel/$v/$exe"
  rm fail-upload
  echo rebuilt >"$channel/$exe"
  echo "desktop/$channel/latest.json" >lost-response
  "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  [ ! -e lost-response ]
  cmp "$channel/$exe" "desktop/$channel/$v/$exe"
  "$site" desktop "$channel" "$v" aaaaaaaaaaaa "$channel"
  if [ "$channel" = stable ]; then diff -r dist/runtime "desktop/$channel/$v/runtime"; fi
  cp -R "desktop/$channel" "before-$channel"
  echo replacement >"$channel/$exe"
  reject "$site" desktop "$channel" "$v" bbbbbbbbbbbb "$channel"
  diff -r "before-$channel" "desktop/$channel"
done
# Simulate a previously published Mac while the latest Windows/Linux builds advance.
mkdir -p desktop/stable/0.0.3
echo '{"version":"0.0.3","files":[]}' >desktop/stable/latest-mac.json
cp desktop/stable/latest-mac.json desktop/stable/mac-pending.json
for channel in nightly stable; do
  suffix=''
  if [ "$channel" = nightly ]; then suffix=-nightly.300; fi
  previous="desktop/$channel/0.0.4$suffix"
  echo hashes >"$previous/integrity.json"
  for version in "0.0.5$suffix" "0.0.6$suffix"; do
    mv "$channel"/apimes-studio-*.exe "$channel/apimes-studio-$version-windows-x64-setup.exe"
    "$site" desktop "$channel" "$version" aaaaaaaaaaaa "$channel"
    [ ! -e "$previous/latest.yml" ]
    test -s "$previous/integrity.json"
    cmp "accepted/$intel" "$image"
  done
done

mkdir github github/updater github/runtime
export APIMES_NIGHTLY_GITHUB=true GH_TOKEN=offline
v=0.0.7-nightly.301
exe=apimes-studio-$v-windows-x64-setup.exe
runtime=apimes-studio-runtime-win32-x64.exe
echo ok >"github/$exe"
echo linux >"github/apimes-studio-$v-linux-x86_64.AppImage"
echo map >"github/updater/$exe.blockmap"
echo deb >"github/apimes-studio-$v-linux-amd64.deb"
for installer in github/*-linux-*; do echo map >"github/updater/${installer##*/}.blockmap"; done
echo runtime >"bun/$runtime"
echo linux >bun/apimes-studio-runtime-linux-x64
rm "bun/$mac" "bun/$lib"
node "$(dirname "$site")/stage-bun-aot-runtime.mjs" bun github/runtime
echo hashes >github/SHA256SUMS.txt
echo map >github/updater/future.blockmap
printf 'version: %s\nfiles:\n  - url: %s\n' "$v" "$exe" >github/updater/stable.yml
for manifest in latest nightly latest-linux nightly-linux; do
  echo "version: $v" >"github/updater/$manifest.yml"
done
cp desktop/nightly/latest.json before.json
old=apimes-studio-0.0.6-nightly.300-windows-x64-setup.exe
echo old >"assets/$old"
cp "$image" "assets/$intel"
CORRUPT="apimes-studio-$v-runtime-win32-x64.exe" reject "$site" desktop nightly "$v" aaaaaaaaaaaa github
cmp before.json desktop/nightly/latest.json
[ ! -e "desktop/nightly/$v/stable.yml" ]
test -s "assets/$old"
test -s desktop/nightly/0.0.6-nightly.300/latest.yml
cat >stale.json <<'JSON'
{"id":934560728,"name":"apimes-studio-0.0.5-nightly.315-windows-x64-setup.exe","state":"starter"}
{"id":78,"name":"apimes-studio-0.0.5-nightly.316-linux-x64.deb","state":"uploaded"}
{"id":79,"name":"apimes-studio-0.0.5-nightly.317-linux-x64.deb","state":"uploaded"}
JSON
"$site" desktop nightly "$v" aaaaaaaaaaaa github 2>publish.log
[ ! -e stale.json ] && [ -e gone ] || exit 1
grep -q '::warning::.*asset 79' publish.log
if grep -q '::warning::.*asset 78' publish.log; then exit 1; fi
cmp "$image" "assets/$intel"
[ ! -e "assets/$old" ]
[ ! -e "desktop/nightly/$v/$exe" ]
[ ! -e "desktop/nightly/$v/runtime/$runtime" ]
cmp "dist/runtime/$lib" "$base/runtime/$lib"
test -s "assets/$exe.blockmap"
test -s "assets/apimes-studio-$v-linux-x86_64.AppImage"
test -s "assets/apimes-studio-$v-runtime-win32-x64.exe.sha256"
grep -qF "https://github.com/wtj-0527/apimes-studio/releases/download/apimes-nightly/$exe" "desktop/nightly/$v/stable.yml"
jq -e --arg url "https://download.apimes.com/desktop/nightly/$v/$exe" 'any(.files[]; .url == $url)' desktop/nightly/latest.json >/dev/null

mkdir -p android/0.0.81 desktop/nightly/9.0.0
echo stale >android/0.0.81/app.apk
echo stale >desktop/nightly/9.0.0/app
mkdir desktop/nightly/9.0.0/runtime
cp "dist/runtime/$lib" "dist/runtime/$lib.sha256" desktop/nightly/9.0.0/runtime/
echo old >assets/apimes-studio-9.0.0-nightly.42-runtime-darwin-arm64.libsqlite3.dylib
for bad in '' '{}' '{' '{"version":""}'; do
  echo "$bad" >android/latest.json
  "$site" prune android 0.0.3
  test -s android/0.0.81/app.apk
done
echo stale >assets/apimes-studio-9.0.0-nightly.42-linux-amd64.deb
FAIL_GET=desktop/nightly/mac-pending.json "$site" prune desktop/nightly 0.0.6-nightly.300
test -s desktop/nightly/9.0.0/app
test -s assets/apimes-studio-9.0.0-nightly.42-linux-amd64.deb
"$site" prune desktop/nightly 0.0.6-nightly.300
[ ! -e desktop/nightly/9.0.0/app ]
[ ! -e "desktop/nightly/9.0.0/runtime/$lib" ]
[ ! -e "desktop/nightly/9.0.0/runtime/$lib.sha256" ]
[ ! -e assets/apimes-studio-9.0.0-nightly.42-runtime-darwin-arm64.libsqlite3.dylib ]
[ ! -e assets/apimes-studio-9.0.0-nightly.42-linux-amd64.deb ]
FAIL_DELETE=android/0.0.81/app.apk "$site" android 0.0.3 300 cert "dist/$arm" 2>android.log
grep -q '::warning::.*android/0.0.81/app.apk' android.log
test -s android/0.0.81/app.apk
"$site" prune android 0.0.3
[ ! -e android/0.0.81/app.apk ]
test -s android/0.0.3/apimes-studio-android-0.0.3.apk
echo 'mac staging: ok'
