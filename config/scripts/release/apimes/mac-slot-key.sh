#!/usr/bin/env bash
set -euo pipefail
# Hash committed native inputs identically on Linux and macOS, before installation.
git ls-tree -r HEAD -- native config/scripts/native-build config/scripts/orcad-distribution \
  config/patches src/packages src/shared/node-runtime src/shared/remote-runtime \
  .github/actions/prepare-orcad-prebuilds .github/workflows/apimes-release.yml \
  package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc "$0" | git hash-object --stdin
