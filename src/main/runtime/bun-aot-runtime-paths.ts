import type { BunAotStagedHelper } from '../../shared/runtime/bun-aot-rollout-policy'
import { orcaFileName } from '../../shared/branding/apimes-machine-names'
import { legacyMachine } from '../../shared/branding/apimes-legacy-machine'
import { link, rm } from 'node:fs/promises'
import { dirname, join, isAbsolute } from 'node:path'

import process from 'node:process'

export function bunAotRuntimeInstallPath(
  userDataPath: string,
  appVersion: string,
  platform: NodeJS.Platform = process.platform
): string {
  const exeSuffix = platform === 'win32' ? '.exe' : ''
  return join(
    userDataPath,
    'runtime',
    'bun-aot',
    appVersion,
    `${orcaFileName(legacyMachine.runtime)}${exeSuffix}`
  )
}
export async function removeBunRuntime(installPath: string): Promise<void> {
  await Promise.all(
    [...new Set([installPath, legacyRuntimePath(installPath)])].map((path) =>
      rm(path, { force: true }).catch(() => {})
    )
  )
}
function legacyRuntimePath(path: string): string {
  return join(dirname(path), legacyMachine.runtime + (process.platform === 'win32' ? '.exe' : ''))
}
export async function migrateBunRuntime(path: string): Promise<void> {
  const previous = legacyRuntimePath(path)
  if (previous !== path) {
    await link(previous, path).catch(() => {})
  }
}
/** Bundled binary staged inside packaged app resources (`resources/runtime/bun-aot/orca-runtime[.exe]`). */
export function bunAotRuntimeBundledPath(
  resourcesPath: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | null {
  if (!resourcesPath || !isAbsolute(resourcesPath)) {
    return null
  }
  const exeSuffix = platform === 'win32' ? '.exe' : ''
  return join(
    resourcesPath,
    'runtime',
    'bun-aot',
    `${orcaFileName(legacyMachine.runtime)}${exeSuffix}`
  )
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
