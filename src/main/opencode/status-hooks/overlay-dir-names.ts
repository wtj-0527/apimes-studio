import { createHash } from 'node:crypto'
import { orcaFileName } from '../../../shared/branding/mes-machine-names'

export const OPENCODE_OVERLAY_DIR = 'opencode-config-overlays'
// Mes fork layer: `apimes-studio-opencode-status.js` in APIMes Studio (mes-machine-names.ts).
export const APIMES_STUDIO_OPENCODE_PLUGIN_FILE = orcaFileName('orca-opencode-status.js')
export const APIMES_STUDIO_OPENCODE2_PLUGIN_FILE = orcaFileName('orca-opencode2-status.js')
/** Orca's names, which plugins an earlier APIMes Studio build wrote still carry. */
export const LEGACY_OPENCODE_PLUGIN_FILES = ['orca-opencode-status.js', 'orca-opencode2-status.js']

export function toSafeDirName(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 32)
}

export function sourceOverlayDirName(sourceConfigDir: string): string {
  return toSafeDirName(`source:${sourceConfigDir}`)
}
