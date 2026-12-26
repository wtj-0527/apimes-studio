import {
  cliInstallCommandName,
  cliCommandName
} from '../../../shared/branding/apimes-machine-names'
import { legacyMachine } from '../../../shared/branding/apimes-legacy-machine'
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  APIMES_DAEMON_CLI_ENTRY_FILENAME,
  APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_FILENAME
} from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { nodeFileContentsEqual } from '../../../shared/file-content/node-file-content-equality'
import { buildUnixCliLauncher } from '../../cli/launchers/cli-dev-launcher'
import { writeFileAtomically } from '../../filesystem/atomic-file-publication'
import { isBunAotExecutable } from '../../../shared/runtime/bun-compiled-executable'
import {
  isBunCompiledExecutable,
  resolveOrcadInstallRoot,
  resolveUserDataPath
} from '../host-runtime/orcad-app-paths'
import { orcadCompileCacheEnv } from '../runtime-launch/orcad-compile-cache'

const RETIRED_LAUNCHER_SUFFIX = '.retired'

let launcherPath: string | null = null

export function getOrcadCliLauncherPath(): string | null {
  return launcherPath
}

export async function prepareOrcadCliLauncher(
  installRoot = resolveOrcadInstallRoot(),
  platform = process.platform
): Promise<void> {
  launcherPath = null
  const entry = join(installRoot, ...APIMES_DAEMON_CLI_ENTRY_FILENAME.split('/'))
  const aotRuntime = isBunAotExecutable()
  // Older slots and source-only runs may lack the CLI (AOT binaries compile the CLI internally).
  if (!aotRuntime && !existsSync(entry)) {
    return
  }
  const userDataPath = resolveUserDataPath()
  const binDir = join(userDataPath, 'cli', 'bin')
  for (const dir of [join(userDataPath, 'cli'), binDir]) {
    if ((await lstat(dir).catch(() => null))?.isSymbolicLink()) {
      throw new Error('Unsafe CLI launcher directory')
    }
  }
  if (platform === 'win32') {
    launcherPath = await prepareWindowsLauncher(installRoot, entry, userDataPath, binDir)
    return
  }
  const script = buildUnixCliLauncher(
    process.execPath,
    entry,
    userDataPath,
    aotRuntime ? 'bun-aot' : isBunCompiledExecutable() ? 'bun-compiled' : 'node',
    undefined,
    orcadCompileCacheEnv(installRoot).NODE_COMPILE_CACHE
  )
  await mkdir(binDir, { recursive: true })
  const names = new Set([cliInstallCommandName(platform), cliCommandName('orca')])
  for (const name of names) {
    const path = join(binDir, name)
    const current = await readFile(path, 'utf8').catch(() => null)
    if (current !== script) {
      writeFileAtomically(path, script, { mode: 0o700 })
    }
    await chmod(path, 0o700)
  }
  if (isApimesForkActive()) {
    for (const old of [legacyMachine.slug, legacyMachine.linuxCli]) {
      await removeOwned(join(binDir, old), (bytes) => {
        const text = bytes.toString()
        const exec = text.match(/^exec '([^'\n]+)'/m)?.[1]
        const cli = text.match(/ '([^'\n]+\/out\/cli\/index.js)' "\$@"$/m)?.[1]
        return (
          text === script ||
          (!!exec &&
            (['node', 'bun-compiled', 'bun-aot'] as const).some(
              (kind) => text === buildUnixCliLauncher(exec, cli ?? entry, userDataPath, kind)
            ))
        )
      })
    }
  }
  launcherPath = join(binDir, cliInstallCommandName(platform))
}

async function removeOwned(path: string, owned: (bytes: Buffer) => boolean): Promise<void> {
  const info = await lstat(path).catch(() => null)
  if (!info?.isFile() || info.nlink !== 1 || info.size > 16 * 1024 * 1024) {
    return
  }
  const bytes = await readFile(path).catch(() => null)
  if (bytes && owned(bytes)) {
    await rm(path, { force: true }).catch(() => {})
  }
}

export function buildWindowsCliLauncherConfig(
  nodePath: string,
  cliEntryPath: string,
  userDataPath: string,
  runtimeKind: 'node' | 'bun-compiled' | 'bun-aot' = 'node'
): string {
  const runtimeLine =
    runtimeKind === 'bun-aot'
      ? 'runtime=bun-aot\n'
      : runtimeKind === 'bun-compiled'
        ? 'runtime=bun-compiled\n'
        : ''
  return `node=${nodePath}\ncli=${cliEntryPath}\nuser-data=${userDataPath}\n${runtimeLine}`
}

/** Native exe preserves arguments that cmd.exe reparses through batch %*. */
async function prepareWindowsLauncher(
  installRoot: string,
  entry: string,
  userDataPath: string,
  binDir: string
): Promise<string | null> {
  const source = join(installRoot, ...APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_FILENAME.split('/'))
  if (!existsSync(source)) {
    return null
  }
  const path = join(binDir, cliCommandName('orca.exe'))
  await mkdir(binDir, { recursive: true })
  const binary = await readFile(source)
  if (!(await nodeFileContentsEqual(path, binary).catch(() => false))) {
    try {
      writeFileAtomically(path, binary)
    } catch {
      // Windows locks running images against overwrite but allows retirement by rename.
      await rename(path, `${path}.${randomUUID()}${RETIRED_LAUNCHER_SUFFIX}`)
      writeFileAtomically(path, binary)
    }
  }
  // The native Windows launcher selects server mode when this sibling config exists.
  const configPath = join(binDir, `${cliCommandName('orca')}-launcher.cfg`)
  const config = buildWindowsCliLauncherConfig(
    process.execPath,
    entry,
    userDataPath,
    isBunAotExecutable() ? 'bun-aot' : isBunCompiledExecutable() ? 'bun-compiled' : 'node'
  )
  if ((await readFile(configPath, 'utf8').catch(() => null)) !== config) {
    writeFileAtomically(configPath, config)
  }
  await removeRetiredLaunchers(binDir)
  if (isApimesForkActive()) {
    await removeOwned(join(binDir, legacyMachine.windowsCli), ownedWindowsImage)
    await removeOwned(join(binDir, legacyMachine.windowsLauncher), (bytes) => {
      const [node, cli] = bytes.toString().split('\n')
      return (
        !!node &&
        !!cli &&
        cli.replaceAll('\\', '/').endsWith('/out/cli/index.js') &&
        (['node', 'bun-compiled', 'bun-aot'] as const).some(
          (kind) =>
            bytes.toString() ===
            buildWindowsCliLauncherConfig(node.slice(5), cli.slice(4), userDataPath, kind)
        )
      )
    })
  }
  return path
}

function ownedWindowsImage(bytes: Buffer): boolean {
  return (
    bytes.toString('ascii', 0, 2) === 'MZ' &&
    bytes.includes('APIMES_STUDIO_WINDOWS_PACKAGED_CLI_LAUNCHER') &&
    bytes.includes(legacyMachine.windowsLauncher)
  )
}

async function removeRetiredLaunchers(binDir: string): Promise<void> {
  const names = await readdir(binDir).catch(() => [])
  await Promise.all(
    names
      .filter(
        (name) =>
          [legacyMachine.windowsCli, cliCommandName('orca.exe')].some((file) =>
            name.startsWith(`${file}.`)
          ) && name.endsWith(RETIRED_LAUNCHER_SUFFIX)
      )
      // Running retired images remain until a later cleanup.
      .map((name) => removeOwned(join(binDir, name), ownedWindowsImage))
  )
}
