import type { BunAotStagedHelper } from '../../shared/runtime/bun-aot-rollout-policy'
import { bunRuntimeFilename } from '../../shared/runtime/bun-aot-artifacts'
import { legacyMachine } from '../../shared/branding/apimes-legacy-machine'
import { link, rm, stat } from 'node:fs/promises'
import { dirname, join, isAbsolute, extname } from 'node:path'

import process from 'node:process'

export function bunAotRuntimeInstallPath(
  userDataPath: string,
  appVersion: string,
  platform: NodeJS.Platform = process.platform
): string {
  return join(userDataPath, 'runtime', 'bun-aot', appVersion, bunRuntimeFilename(platform))
}
export async function removeBunRuntime(installPath: string): Promise<void> {
  await Promise.all(
    [...new Set([installPath, legacyRuntimePath(installPath)])].map((path) =>
      rm(path, { force: true }).catch(() => {})
    )
  )
}
function legacyRuntimePath(path: string): string {
  return join(dirname(path), legacyMachine.runtime + extname(path))
}
export async function pruneLegacyWindowsRuntime(directory: string): Promise<void> {
  const current = join(directory, bunRuntimeFilename('win32'))
  if ((await stat(current).catch(() => null))?.isFile()) {
    await rm(legacyRuntimePath(current), { force: true }).catch(() => {})
  }
}
export async function migrateBunRuntime(path: string): Promise<void> {
  const previous = legacyRuntimePath(path)
  if (previous !== path) {
    await link(previous, path).catch(() => {})
  }
}
/** Bundled binary staged inside packaged app resources (`resources/runtime/bun-aot/apimes-studio-runtime[.exe]`). */
export function bunAotRuntimeBundledPath(
  resourcesPath: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | null {
  if (!resourcesPath || !isAbsolute(resourcesPath)) {
    return null
  }
  return join(resourcesPath, 'runtime', 'bun-aot', bunRuntimeFilename(platform))
}
export function bunAotDisabledAfterFailureMarkerPath(
  userDataPath: string,
  appVersion: string,
  stagedHelper?: BunAotStagedHelper
): string {
  // Stored outside `runtime/bun-aot/<version>` so pruning superseded binaries preserves rollback protection.
  const name = stagedHelper ? `${appVersion}.${stagedHelper}` : appVersion
  return join(userDataPath, 'runtime', 'bun-aot-failures', `${name}.marker`)
}
