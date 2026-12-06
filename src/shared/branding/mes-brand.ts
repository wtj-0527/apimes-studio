// Mes is a fork of Orca (https://github.com/stablyai/orca, MIT). Upstream copy keeps saying
// "Orca"; rewriting it here, at display time, keeps the locale catalogs identical to upstream so
// syncing them never conflicts. Lowercase identifiers (the `orca` CLI, orca:// links, file
// names, domains) are not brand copy and stay as they are.

import { isMesForkActive } from './mes-fork-mode'

export const MES_PRODUCT_NAME = 'APIMes Studio'

const UPSTREAM_BRAND = /\bOrca\b/g

/** Replaces the upstream product name in user-facing copy. */
// Folder names in copy (`~/.apimes-studio-remote`, `~/.orca`) follow mes-machine-names.ts.
const UPSTREAM_HOME_DIRS: readonly [RegExp, string][] = [
  [/~\/\.apimes-studio-remote\b/g, '~/.apimes-studio-remote'],
  [/(~\/|%USERPROFILE%\\)\.orca(?![\w-])/g, '$1.apimes-studio'],
  [/\borca:\/\//g, 'apimes-studio://'],
  // The repo config file (`orca.yaml`) and repo folder (`.orca/`) follow mes-machine-names.ts.
  [/\borca\.yaml\b/g, 'apimes-studio.yaml'],
  [/(^|[\s`'"(])\.orca\//g, '$1.apimes-studio/'],
  // Bundled skill names (config/scripts/skills/bundle-generation/mes-skill-text.mjs).
  [
    /(?<![\w-])orca-(cli|computer-use|emulator-android|emulator|jira|linear|per-workspace-env|plugin-authoring)(?![\w-])/g,
    'apimes-studio-$1'
  ]
]

export function applyMesBrand(text: string): string {
  if (!isMesForkActive() || !/Orca|\.orca|orca:\/\/|orca\.yaml|orca-/.test(text)) {
    return text
  }
  return UPSTREAM_HOME_DIRS.reduce(
    (copy, [pattern, name]) => copy.replace(pattern, name),
    text.replace(UPSTREAM_BRAND, MES_PRODUCT_NAME)
  )
}

/** i18next post-processor: every translated string (t(), <Trans>, fallbacks) passes through it. */
export const MES_BRAND_POST_PROCESSOR = {
  type: 'postProcessor' as const,
  name: 'mes-brand',
  process: (value: unknown): unknown => (typeof value === 'string' ? applyMesBrand(value) : value)
}
