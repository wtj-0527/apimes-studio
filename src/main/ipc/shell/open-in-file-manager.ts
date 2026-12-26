import { shell } from 'electron'
import type { ShellOpenLocalPathResult } from '../../../shared/shell/opening/shell-open-types'
import { resolveOwnedPathTarget } from './shell-owned-path-target'
type ShellHandlerStore = Parameters<typeof resolveOwnedPathTarget>[2]
export async function openInFileManager(
  store: ShellHandlerStore,
  pathValue: string,
  ownerHostId: unknown
): Promise<ShellOpenLocalPathResult> {
  const target = await resolveOwnedPathTarget(pathValue, ownerHostId, store)
  if (!target.ok) {
    return target
  }
  try {
    shell.showItemInFolder(target.path)
    return { ok: true }
  } catch {
    return { ok: false, reason: 'launch-failed' }
  }
}
