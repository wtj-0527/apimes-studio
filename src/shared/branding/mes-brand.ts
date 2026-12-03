// Mes is a fork of Orca (https://github.com/stablyai/orca, MIT). Upstream copy keeps saying
// "Orca"; rewriting it here, at display time, keeps the locale catalogs identical to upstream so
// syncing them never conflicts. Lowercase identifiers (the `orca` CLI, orca:// links, file
// names, domains) are not brand copy and stay as they are.

import { isMesForkActive } from './mes-fork-mode'

export const MES_PRODUCT_NAME = 'APIMes Studio'

const UPSTREAM_BRAND = /\bOrca\b/g

/** Replaces the upstream product name in user-facing copy. */
export function applyMesBrand(text: string): string {
  return text.includes('Orca') && isMesForkActive()
    ? text.replace(UPSTREAM_BRAND, MES_PRODUCT_NAME)
    : text
}

/** i18next post-processor: every translated string (t(), <Trans>, fallbacks) passes through it. */
export const MES_BRAND_POST_PROCESSOR = {
  type: 'postProcessor' as const,
  name: 'mes-brand',
  process: (value: unknown): unknown => (typeof value === 'string' ? applyMesBrand(value) : value)
}
