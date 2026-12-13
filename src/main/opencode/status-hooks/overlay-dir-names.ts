import { createHash } from 'node:crypto'
import { orcaFileName } from '../../../shared/branding/apimes-machine-names'

export const OPENCODE_OVERLAY_DIR = 'opencode-config-overlays'
// APIMes fork layer: `apimes-studio-opencode-status.js` in APIMes Studio (apimes-machine-names.ts).
export const APIMES_STUDIO_OPENCODE_PLUGIN_FILE = orcaFileName('orca-opencode-status.js')
export const APIMES_STUDIO_OPENCODE2_PLUGIN_FILE = orcaFileName('orca-opencode2-status.js')

export function toSafeDirName(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 32)
}

export function sourceOverlayDirName(sourceConfigDir: string): string {
  return toSafeDirName(`source:${sourceConfigDir}`)
}
