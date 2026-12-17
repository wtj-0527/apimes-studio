#!/usr/bin/env bash
set -euo pipefail

# Only the two verified legacy uploads lack a source binding. Never search by name.
source_record="$(jq -ce '
  if .storage == "sealed-v1" then .source
  elif .storage == null and .version == "0.0.3-nightly.232" then
    {run:"50006190250", artifact:"17095826474", sha:"9e1e4049102c9bc026ab28c9217fa1d6978e5982",
     digest:"52dbbf2d3384bdf9748d2c90ecee2292f7cca0359a1e02d1c22fb82bbd0fe6dc"}
  elif .storage == null and .version == "0.0.3-nightly.234" then
    {run:"50016849342", artifact:"17100310580", sha:"6c4856bbbdfb489a8454ff96a492530e6a4b5291",
     digest:"750c947140010b3935aa776c2b1a8139d6542bf4ec93bb2a1ce8db457f0869f7"}
  else error("No verified release source") end
  | select([.run,.artifact] | all(type == "string"))
  | select([.run,.artifact] | all(test("^[1-9][0-9]*\\z")))
  | select((.sha | test("^[a-f0-9]{40}\\z")) and (.digest | test("^[a-f0-9]{64}\\z")))
' <<<"$1")"

api=repos/wtj-0527/apimes-studio/actions
run="$(gh api "$api/runs/$(jq -r .run <<<"$source_record")")"
artifact="$(gh api "$api/artifacts/$(jq -r .artifact <<<"$source_record")")"
jq -nce --argjson s "$source_record" --argjson p "$1" --arg channel "$2" \
  --argjson r "$run" --argjson a "$artifact" '
  def trusted: .id == 1481555741 and .full_name == "wtj-0527/apimes-studio";
  if ($r.repository | trusted) and ($r.head_repository | trusted)
    and $r.workflow_id == 439951974 and $r.path == ".github/workflows/apimes-release.yml"
    and ($r.event == "push" or $r.event == "workflow_dispatch")
    and $r.status == "completed" and $r.conclusion == "success"
    and ($r.id | tostring) == $s.run and $r.head_sha == $s.sha
    and ($p.commit == $s.sha or $p.commit == $s.sha[0:12])
    and (if $channel == "nightly" then
      $r.head_branch == "main" and ($p.version | endswith("-nightly." + ($r.run_number | tostring)))
    else $channel == "stable" and ($r.head_branch == ("apimes-v" + $p.version)
      or ($r.event == "workflow_dispatch" and $r.head_branch == "main")) end)
    and ($a.id | tostring) == $s.artifact and $a.name == "apimes-studio-macos"
    and $a.expired == false and ($a.expires_at | fromdateiso8601) > now
    and $a.digest == ("sha256:" + $s.digest)
    and $a.workflow_run.repository_id == $r.repository.id
    and $a.workflow_run.head_repository_id == $r.head_repository.id
    and $a.workflow_run.id == $r.id and $a.workflow_run.head_sha == $s.sha
    and $a.workflow_run.head_branch == $r.head_branch
  then $s | {run, artifact}
  else error("Untrusted or expired macOS build artifact") end'
