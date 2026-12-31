import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  APIMES_DAEMON_MOBILE_WEB_MANIFEST,
  APIMES_DAEMON_SERVER_TARGET_FILENAME,
  APIMES_DAEMON_VERSION,
  orcadArtifactFilenames,
  orcadIdentityFilenames,
  orcadMobileWebAssetFilenames,
  APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_FILENAME
} from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { orcadStandaloneArtifactFilenames } from '../../../shared/remote-runtime/orcad-distribution/orcad-standalone-artifacts'
import {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} from '../../../shared/node-runtime/node-runtime-pin'
import { orcadAgentBrowserNativeName } from '../../../shared/remote-runtime/orcad-distribution/orcad-agent-browser-name'

/** Hash installed bytes in the build's order; a version marker is not proof of delivery. */
export async function readOrcadArtifactIdentity(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const filename of await listOrcadArtifactFilenames(directory)) {
    for await (const chunk of createReadStream(join(directory, filename))) {
      hash.update(chunk)
    }
  }
  return `${APIMES_DAEMON_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

/** The installed files the artifact identity covers, in the build's order. */
export async function listOrcadArtifactFilenames(directory: string): Promise<string[]> {
  const pathExists = (filename: string): Promise<boolean> =>
    access(join(directory, filename)).then(
      () => true,
      () => false
    )
  async function installedLauncher(files: string[]): Promise<string[]> {
    const current = APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_FILENAME
    const index = files.indexOf(current)
    if (index !== -1 && !(await pathExists(current)) && (await pathExists('bin/orca.exe'))) {
      files[index] = 'bin/orca.exe'
    }
    return files
  }
  const standaloneBin = (await pathExists('apimes-studiod.exe'))
    ? 'apimes-studiod.exe'
    : (await pathExists('apimes-studiod'))
      ? 'apimes-studiod'
      : null
  if (standaloneBin) {
    if (await pathExists(APIMES_DAEMON_SERVER_TARGET_FILENAME)) {
      const target = z
        .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
        .parse(
          (await readFile(join(directory, APIMES_DAEMON_SERVER_TARGET_FILENAME), 'utf8')).trim()
        )
      const platform = target.startsWith('win32-')
        ? 'win32'
        : target.startsWith('darwin-')
          ? 'darwin'
          : 'linux'
      const browser = orcadAgentBrowserNativeName(
        platform,
        target.split('-')[1] ?? '',
        target.endsWith('-musl') ? 'musl' : 'glibc'
      )
      const mobileWebAssets = (await pathExists(APIMES_DAEMON_MOBILE_WEB_MANIFEST))
        ? orcadMobileWebAssetFilenames(
            await readFile(join(directory, APIMES_DAEMON_MOBILE_WEB_MANIFEST), 'utf8')
          )
        : null
      const filenames = orcadStandaloneArtifactFilenames(target, mobileWebAssets)
      if (await pathExists(browser)) {
        filenames.push(browser)
      }
      return installedLauncher(filenames)
    }
    const exeSuffix = standaloneBin.endsWith('.exe') ? '.exe' : ''
    const candidates = [
      standaloneBin,
      `bin/apimes-studio-terminal-host${exeSuffix}`,
      `bin/apimes-studio-sidecar${exeSuffix}`
    ]
    const present = await Promise.all(candidates.map(pathExists))
    return candidates.filter((_, index) => present[index])
  }
  const target = z
    .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
    .parse((await readFile(join(directory, APIMES_DAEMON_SERVER_TARGET_FILENAME), 'utf8')).trim())
  const platform = target.startsWith('win32-')
    ? 'win32'
    : target.startsWith('darwin-')
      ? 'darwin'
      : 'linux'
  const browser = orcadAgentBrowserNativeName(
    platform,
    target.split('-')[1] ?? '',
    target.endsWith('-musl') ? 'musl' : 'glibc'
  )
  const filenames = orcadArtifactFilenames(
    target,
    orcadMobileWebAssetFilenames(
      await readFile(join(directory, APIMES_DAEMON_MOBILE_WEB_MANIFEST), 'utf8')
    )
  )
  if (await pathExists(browser)) {
    filenames.push(browser)
  }
  return installedLauncher(orcadIdentityFilenames(filenames))
}
