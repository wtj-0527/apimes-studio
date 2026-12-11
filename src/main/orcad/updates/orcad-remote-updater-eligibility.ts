// Cheap install facts only: nothing here may import the archive, staging or updater graph.
import { serverLauncherNames } from '../../../shared/branding/mes-machine-names'
import { access, constants, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  APIMES_DAEMON_REMOTE_DIRNAME,
  parseOrcadServerTarballManifest
} from '../../../shared/remote-runtime/serve-supervisor/orcad-supervised-update-handoff'
import { APIMES_DAEMON_ACTIVATION_FILENAME } from '../../managed-server/activation/orcad-activation-record'
import {
  APIMES_DAEMON_ACTIVATION_TRANSACTION_DIRNAME,
  APIMES_DAEMON_ACTIVATION_TRANSACTION_FILENAME
} from '../../managed-server/activation/orcad-activation-transaction'
import type { LinuxServerArch } from './orcad-release-source'

export function asLinuxServerArch(platform: NodeJS.Platform, arch: string): LinuxServerArch | null {
  if (platform !== 'linux') {
    return null
  }
  return arch === 'x64' || arch === 'arm64' ? arch : null
}

/** The slot store may not exist yet; its nearest existing ancestor decides. */
export async function probeOrcadRemoteStoreWritable(
  userDataPath: string,
  signal?: AbortSignal
): Promise<boolean> {
  let candidate = resolve(join(userDataPath, APIMES_DAEMON_REMOTE_DIRNAME))
  for (;;) {
    signal?.throwIfAborted()
    try {
      await access(candidate, constants.W_OK)
      return true
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        return false
      }
      const parent = dirname(candidate)
      if (parent === candidate) {
        return false
      }
      candidate = parent
    }
  }
}

/** Base tarballs (`node-tarball`, `standalone-bun`) and `activated-slot` are eligible for supervised updates; `none` is not. */
export type StandaloneOrcadInstallKind =
  | 'node-tarball'
  | 'activated-slot'
  | 'standalone-bun'
  | 'none'

export async function classifyStandaloneOrcadInstall(
  installRoot: string,
  userDataPath: string
): Promise<StandaloneOrcadInstallKind> {
  const parentDir = dirname(resolve(installRoot))
  try {
    const manifest = parseOrcadServerTarballManifest(
      await readFile(join(parentDir, 'VERSION'), 'utf8')
    )
    if (manifest) {
      // Mes fork layer: APIMes Studio's server launcher (`apimes`), or Orca's on older installs.
      await Promise.any(serverLauncherNames().map((name) => stat(join(parentDir, 'bin', name))))
      return manifest.runtime === 'standalone-bun' ? 'standalone-bun' : 'node-tarball'
    }
  } catch {
    // Not a base tarball; it may be a slot this profile activated.
  }
  const remoteRoot = resolve(join(userDataPath, APIMES_DAEMON_REMOTE_DIRNAME))
  // The server resolves its own install root through links; the data root keeps its configured spelling.
  const real = (path: string): Promise<string> => realpath(path).catch(() => path)
  if ((await real(parentDir)) !== (await real(remoteRoot))) {
    return 'none'
  }
  // A first cutover boots the candidate before the activation record is committed.
  const markers = [
    join(remoteRoot, APIMES_DAEMON_ACTIVATION_FILENAME),
    join(
      remoteRoot,
      APIMES_DAEMON_ACTIVATION_TRANSACTION_DIRNAME,
      APIMES_DAEMON_ACTIVATION_TRANSACTION_FILENAME
    )
  ]
  for (const marker of markers) {
    if (await stat(marker).catch(() => null)) {
      return 'activated-slot'
    }
  }
  return 'none'
}
