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
headers='' upload='' sig='' condition='' method='' prefix='' delimiter=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --dump-header) headers="$2" ;;
    --output) output="$2" ;;
    --aws-sigv4) sig="$2" ;;
    --upload-file) upload="$2" ;;
    --head) head=true ;;
    -H) case "$2" in If-*) condition="$2" ;; esac ;;
    -X) method="$2" ;;
    --data-urlencode) case "$2" in prefix=*) prefix="${2#*=}" ;; delimiter=*) delimiter="${2#*=}" ;; esac ;;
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
[ "$sig" = aws:amz:auto:s3 ] || exit 1
if [ "$1" = https://offline.invalid/test ]; then
  # Only the pruning cases list the bucket.
  [ -e list-bucket ] || exit 1
  if [ -n "$delimiter" ]; then
    for file in "$prefix"*/; do echo "<Prefix>$file</Prefix>"; done
  else
    find "$prefix" -type f | sed 's#//#/#; s#.*#<Key>&</Key>#'
  fi
  exit
fi
[ "$sig" = aws:amz:auto:s3 ] && [[ "$1" == https://offline.invalid/test/* ]] || exit 1
file="${1#https://offline.invalid/test/}"
etag() { echo "\"$(shasum "$1" | cut -d ' ' -f 1)\""; }
if [ "$method" = DELETE ]; then rm "$file"; exit; fi
if [ -n "$upload" ]; then
  if [ -e deny ] && [[ "$file" == $(cat deny) ]]; then echo 500; exit; fi
  case "$condition" in
    'If-None-Match: *') if [ -e "$file" ]; then echo 412; exit; fi ;;
    'If-Match: '*) if [ "$(etag "$file")" != "${condition#*: }" ]; then echo 412; exit; fi ;;
  esac
  mkdir -p "$(dirname "$file")"
  if [[ "$file" == */latest-mac.yml ]]; then
    test -s "$(dirname "$file")/update-macos-arm64.zip"
  fi
  cp "$upload" "$file"
  echo 200
elif [ -f "$file" ]; then
  echo "ETag: $(etag "$file")" >"$headers"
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


# Same-version re-release: 0.0.3 is live from commit A, B and C are later main commits.
v=0.0.3
A=aaaaaaaaaaaa B=bbbbbbbbbbbb C=cccccccccccc
root=desktop/stable/$v
arm=apimes-studio-$v-macos-arm64.dmg
intel=apimes-studio-$v-macos-x64.dmg
export GH_REPO=wtj-0527/apimes-studio
cat >gh <<'GH'
#!/usr/bin/env bash
set -eu
[ ! -e gh-down ] || exit 1
case "$2" in
  repos/*/compare/*...main) case "$2" in *dddddddddddd*) echo diverged ;; *) echo ahead ;; esac ;;
  repos/*/compare/*)
    range="${2##*/}"; from="${range%...*}"; to="${range#*...}"
    if [[ "$from" < "$to" ]]; then echo ahead; else echo behind; fi ;;
  repos/*/commits/apimes-v0.0.3) cat tag ;;
  upload) echo "$*" >>uploads ;;
  view) cat tag ;;
  *) exit 1 ;;
esac
GH
build() { # <dir> <content>: Windows and Linux
  mkdir -p "$1/updater" "$1/integrity" "$1/runtime"
  printf 'win %s' "$2" >"$1/apimes-studio-$v-windows-x64-setup.exe"
  printf 'runtime %s' "$2" >"$1/runtime/apimes-studio-runtime-win32-x64.exe"
  printf 'version: %s\nfiles:\n  - url: apimes-studio-%s-windows-x64-setup.exe\nsha512: %s\n' "$v" "$v" "$2" >"$1/updater/latest.yml"
  cp "$1/updater/latest.yml" "$1/updater/stable.yml"
  printf 'win %s' "$2" | shasum -a 256 | cut -d ' ' -f 1 >"$1/integrity/asar-win.sha256"
}
build_mac() { # <dir> <content>
  mkdir -p "$1/updater" "$1/integrity"
  printf 'arm %s' "$2" >"$1/$arm"
  printf 'intel %s' "$2" >"$1/$intel"
  printf 'zip %s' "$2" >"$1/updater/update-macos-arm64.zip"
  printf 'version: %s\nfiles:\n  - url: update-macos-arm64.zip\nsha512: %s\n' "$v" "$2" >"$1/updater/latest-mac.yml"
  printf 'mac %s' "$2" | shasum -a 256 | cut -d ' ' -f 1 >"$1/integrity/asar-mac.sha256"
  sed "s/0.0.3-nightly.232/$v/" dist/notary.json >"$1/notary.json"
}
staple() { # <accepted dir>: staples and finishes the pending build
  local snap pending
  snap="$("$site" mac-plan stable "$("$site" mac-pending stable)" | jq -er .snapshot)"
  "$site" mac-fetch stable "$1" "$snap"
  printf ticket >>"$1/$arm"; printf ticket >>"$1/$intel"
  pending="$("$site" mac-restage stable "$1" "$snap")"
  "$(dirname "$site")/mac-finish.sh" stable "$pending"
}
live() { jq -r "$1" desktop/stable/latest.json; }
export MAC_SIGNED=true TAG=apimes-v$v
for c in A B C D; do build "wl$c" "$c"; build_mac "mac$c" "$c"; done
"$site" desktop stable "$v" "$A" wlA
echo "$A" >tag
"$site" desktop-mac stable "$v" "$A" macA
staple stapledA
[ "$(live .commit)" = "$A" ]
[ "$(jq -r .commit desktop/stable/latest-mac.json)" = "$A" ]
[ -z "$("$site" mac-pending stable)" ]
[ -z "$(find desktop/stable -maxdepth 1 -name "*-stapled.*")" ]
cp -R desktop/stable before

# Without the switch the live version stays as it is, whatever the commit.
reject "$site" desktop stable "$v" "$B" wlB
diff -r before desktop/stable
fA=$v-respin.10.1 fB=$v-respin.11.1 fC=$v-respin.12.1
unlisted() { reject env RESPIN_FOLDER="$fB" "$site" "$@"; diff -r before desktop/stable; }
unlisted desktop stable "$v" 999999999999 wlB
unlisted desktop stable "$v" dddddddddddd wlB
unlisted desktop stable 0.0.4 "$B" wlB
unlisted desktop nightly "$v" "$B" wlB
touch gh-down; unlisted desktop stable "$v" "$B" wlB; rm gh-down
reject env RESPIN_FOLDER=../x "$site" desktop stable "$v" "$B" wlB
reject "$site" respin-check stable "$v" 999999999999
"$site" respin-check stable "$v" "$B"
diff -r before desktop/stable

# A failure while files upload leaves the old build listed; the same run then finishes.
echo "desktop/stable/$fB/latest.yml" >deny
unlisted_files() { cmp before/latest.json desktop/stable/latest.json; cmp "before/$v/latest.yml" "$root/latest.yml"; }
reject env RESPIN_FOLDER="$fB" "$site" desktop stable "$v" "$B" wlB
unlisted_files
rm deny
RESPIN_FOLDER="$fB" "$site" desktop stable "$v" "$B" wlB
RESPIN_FOLDER="$fB" "$site" desktop stable "$v" "$B" wlB
reject env RESPIN_FOLDER="$fB" "$site" desktop stable "$v" "$B" wlC
[ "$(live .commit)" = "$B" ]
[ "$(live '.files[0].url')" = "https://download.apimes.com/desktop/stable/$fB/apimes-studio-$v-windows-x64-setup.exe" ]
for name in latest.yml stable.yml; do
  grep -q 'sha512: B' "$root/$name"
  grep -q "/desktop/stable/$fB/apimes-studio-$v-windows-x64-setup.exe" "$root/$name"
done
# The old files and hashes stay, and macOS is still the old build.
cmp "before/$v/apimes-studio-$v-windows-x64-setup.exe" "$root/apimes-studio-$v-windows-x64-setup.exe"
cmp "before/$v/runtime/apimes-studio-runtime-win32-x64.exe" "$root/runtime/apimes-studio-runtime-win32-x64.exe"
cmp before/latest-mac.json desktop/stable/latest-mac.json
jq -e --slurpfile old before/latest.json '[.files[] | select(.name | contains("-macos-"))] ==
  [$old[0].files[] | select(.name | contains("-macos-"))]' desktop/stable/latest.json >/dev/null
jq -e --slurpfile old "before/$v/integrity.json" '($old[0].asar_sha256 - .asar_sha256) == [] and
  (.asar_sha256 | length) == 3' "$root/integrity.json" >/dev/null

# Staging macOS lists nothing. Once stapled it replaces the old build everywhere at once.
echo "$B" >tag
RESPIN_FOLDER="$fB" "$site" desktop-mac stable "$v" "$B" macB
cmp before/latest-mac.json desktop/stable/latest-mac.json
cmp "before/$v/latest-mac.yml" "$root/latest-mac.yml"
[ "$("$site" mac-pending stable | jq -r .commit)" = "$B" ]
reject "$site" mac-plan stable "$(jq -c '.folder="0.0.4-respin.1.1"' desktop/stable/mac-pending.json)"
echo desktop/stable/latest-mac.json >deny
reject staple failedB
rm deny
[ "$("$site" mac-pending stable | jq -r .stapled)" = true ]
"$(dirname "$site")/mac-finish.sh" stable "$("$site" mac-pending stable)"
[ -z "$("$site" mac-pending stable)" ]
[ "$(jq -r .commit desktop/stable/latest-mac.json)" = "$B" ]
grep -q 'sha512: B' "$root/latest-mac.yml"
grep -q "/desktop/stable/$fB/update-macos-arm64.zip" "$root/latest-mac.yml"
jq -e --arg f "$fB" '[.files[] | select(.name | contains("-macos-"))] | length == 2 and
  all(.[]; .url == "https://download.apimes.com/desktop/stable/\($f)-stapled.\(.sha256)/\(.name)")' \
  desktop/stable/latest.json >/dev/null
# The counted download link accepts one folder level only.
live '.files[].url' | while read -r url; do
  [[ "$url" =~ ^https://download\.apimes\.com/desktop/stable/[0-9A-Za-z][0-9A-Za-z.+-]*/[0-9A-Za-z][0-9A-Za-z._+-]*\.(dmg|exe)$ ]]
done
cmp "before/$v/update-macos-arm64.zip" "$root/update-macos-arm64.zip"
[ "$(tail -1 uploads | grep -c "release upload apimes-v$v")" = 1 ]

# An older commit never comes back: not its Windows build, nor a macOS build still pending.
reject env RESPIN_FOLDER="$fA" "$site" desktop stable "$v" "$A" wlA
jq -c --arg c "$A" --arg f "$fA" '.commit=$c | .folder=$f' desktop/stable/mac-pending.json >old-pending
cp old-pending desktop/stable/mac-pending.json
cp desktop/stable/latest-mac.json current-mac
"$site" mac-promote stable "$("$site" mac-pending stable)"
cmp current-mac desktop/stable/latest-mac.json
grep -q 'sha512: B' "$root/latest-mac.yml"
[ -z "$("$site" mac-pending stable)" ]

# Pruning keeps every folder the manifests name (B's update zip is named only by its yml).
touch list-bucket
mkdir -p desktop/stable/0.0.2 "desktop/stable/$v-respin.9.1"
echo old >desktop/stable/0.0.2/app.exe
echo '{}' >desktop/stable/0.0.2/integrity.json
echo orphan >"desktop/stable/$v-respin.9.1/app.exe"
RESPIN_FOLDER="$fC" "$site" desktop stable "$v" "$C" wlC
[ ! -e desktop/stable/0.0.2/app.exe ]
[ -e desktop/stable/0.0.2/integrity.json ]
[ ! -e "desktop/stable/$v-respin.9.1/app.exe" ]
[ -e "desktop/stable/$fB/update-macos-arm64.zip" ]
[ "$(find desktop/stable -path "*/$fB-stapled.*/*.dmg" | wc -l | tr -d ' ')" = 2 ]
[ -e "$root/latest.yml" ]
[ -e "desktop/stable/$fC/apimes-studio-$v-windows-x64-setup.exe" ]
[ "$(live .commit)" = "$C" ]
grep -q 'sha512: C' "$root/latest.yml"
echo 'mac staging: ok'
