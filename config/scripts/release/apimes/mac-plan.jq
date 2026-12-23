.version as $v
| (if $channel == "nightly" then "-nightly[.][0-9]+" else "" end) as $suffix
| (["arm64", "x64"] | map("apimes-studio-\($v)-macos-\(.).dmg")) as $names
| ([.files[] | select(.name | ascii_downcase | endswith(".dmg"))] | sort_by(.name)) as $dmgs
| .storage as $storage
| (.folder // $v) as $folder
| if ($storage == null or ($storage == "sealed-v1" and .stapled == null) or ($storage == "stapled-v1" and .stapled == true))
    and .signed == true and (.failed != true)
    and ((has("channel") | not) or .channel == $channel)
    and ($v | test("^[0-9]+[.][0-9]+[.][0-9]+" + $suffix + "\\z"))
    and ($folder == $v or ($channel == "stable" and ($folder | startswith($v + "-respin."))
      and ($folder | ltrimstr($v + "-respin.") | test("^[1-9][0-9]*[.][1-9][0-9]*\\z"))))
    and (.commit | test("^[a-f0-9]{12}([a-f0-9]{28})?\\z"))
    and (.tag == "" or .tag == null or .tag == (if $channel == "nightly" then "apimes-nightly" else "apimes-v" + $v end))
    and ($dmgs | map(.name)) == $names
    and (.submissions | map(.name) | sort) == $names
    and (.submissions | map(.id) | unique | length) == 2
    and all(.submissions[]; .id | test("^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\\z"))
    and all($dmgs[];
      .url == ("https://download.apimes.com/desktop/" + $channel + "/" + $folder
        + (if $storage != "stapled-v1" then "/" elif $folder == $v then "/stapled/" + .sha256 + "/"
           else "-stapled." + .sha256 + "/" end) + .name)
      and (.bytes | type == "number" and . > 0 and floor == .)
      and (.sha256 | test("^[a-f0-9]{64}\\z")))
  then {stapled: (.stapled == true), channel: $channel, version: $v, dmgs: ($dmgs | map({name, bytes, sha256}))}
  else error("Invalid signed macOS staging manifest") end
