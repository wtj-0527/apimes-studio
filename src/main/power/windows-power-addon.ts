import { createRequire } from 'node:module'
import type * as WindowsPower from '@orca/windows-power'

export function loadWindowsPowerAddon(): typeof WindowsPower {
  return createRequire(__filename)('@orca/windows-power')
}
