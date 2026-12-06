// Imported first by orcad's entry (esbuild runs it first), before anything reads the layout owner.
import { settleServerLayoutOwnerEnv } from './host-layout-owner'

/** Substituted by the dark builds (config/dark-build-switches.cjs); undeclared elsewhere. */
declare const APIMES_STUDIO_LAYOUT_OWNER: 'window' | 'main' | undefined

// oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside dark builds; a bare read throws.
if (typeof APIMES_STUDIO_LAYOUT_OWNER !== 'undefined' && APIMES_STUDIO_LAYOUT_OWNER === 'main') {
  settleServerLayoutOwnerEnv()
}
