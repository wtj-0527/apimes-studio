#!/usr/bin/env bash
# CI-only. Use a new checkout of main on every retry so the other platform's
# update (or a newer manual bump) survives non-fast-forward races.
set -euo pipefail
: "${MOBILE_PLATFORM:?}" "${PUBLISHED_VERSION:?}"
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
for attempt in 1 2 3; do
  git fetch origin main
  git switch --detach FETCH_HEAD
  node mobile/scripts/bump-mobile-version.mjs patch
  if git diff --quiet -- mobile/app.json; then exit 0; fi
  git commit -m "chore(mobile): advance $MOBILE_PLATFORM after $PUBLISHED_VERSION" -- mobile/app.json
  if git push origin HEAD:refs/heads/main; then exit 0; fi
  echo "Push failed on attempt $attempt, checking main again"
done
exit 1
