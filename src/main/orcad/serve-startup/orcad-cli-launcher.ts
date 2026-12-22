import {
  cliInstallCommandName,
  cliCommandName
} from '../../../shared/branding/apimes-machine-names'
import { legacyMachine } from '../../../shared/branding/apimes-legacy-machine'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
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

// The native Windows launcher selects server mode when this sibling config exists.
export const APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_CONFIG_FILENAME = legacyMachine.windowsLauncher
const RETIRED_LAUNCHER_SUFFIX = '.retired'

let launcherPath: string | null = null

export function getOrcadCliLauncherPath(): string | null {
  return launcherPath
}

export async function prepareOrcadCliLauncher(): Promise<void> {
  launcherPath = null
  const installRoot = resolveOrcadInstallRoot()
  const entry = join(installRoot, ...APIMES_DAEMON_CLI_ENTRY_FILENAME.split('/'))
  const aotRuntime = isBunAotExecutable()
  // Older slots and source-only runs may lack the CLI (AOT binaries compile the CLI internally).
  if (!aotRuntime && !existsSync(entry)) {
    return
  }
  const userDataPath = resolveUserDataPath()
  const binDir = join(userDataPath, 'cli', 'bin')
  if (process.platform === 'win32') {
    launcherPath = await prepareWindowsLauncher(installRoot, entry, userDataPath, binDir)
    return
  }
  const script = buildUnixCliLauncher(
    process.execPath,
    entry,
    userDataPath,
    aotRuntime ? 'bun-aot' : isBunCompiledExecutable() ? 'bun-compiled' : 'node'
  )
  await mkdir(binDir, { recursive: true })
  // Older clients type the Linux desktop `orca-ide claude-teams` into server terminals.
  const names = new Set([cliInstallCommandName(process.platform), legacyMachine.slug])
  if (process.platform === 'linux') {
    names.add(legacyMachine.linuxCli)
  }
  for (const name of names) {
    const path = join(binDir, name)
    const current = await readFile(path, 'utf8').catch(() => null)
    if (current !== script) {
      writeFileAtomically(path, script, { mode: 0o700 })
    }
    await chmod(path, 0o700)
  }
  launcherPath = join(binDir, cliInstallCommandName(process.platform))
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
  const path = join(binDir, cliCommandName(legacyMachine.windowsCli))
  await mkdir(binDir, { recursive: true })
  await removeRetiredLaunchers(binDir)
  const binary = await readFile(source)
  for (const target of new Set([path, join(binDir, legacyMachine.windowsCli)])) {
    if (!(await nodeFileContentsEqual(target, binary).catch(() => false))) {
      try {
        writeFileAtomically(target, binary)
      } catch {
        // Windows locks running images against overwrite but allows retirement by rename.
        await rename(target, `${target}.${randomUUID()}${RETIRED_LAUNCHER_SUFFIX}`)
        writeFileAtomically(target, binary)
      }
    }
  }
  const configPath = join(binDir, APIMES_DAEMON_WINDOWS_CLI_LAUNCHER_CONFIG_FILENAME)
  const config = buildWindowsCliLauncherConfig(
    process.execPath,
    entry,
    userDataPath,
    isBunAotExecutable() ? 'bun-aot' : isBunCompiledExecutable() ? 'bun-compiled' : 'node'
  )
  if ((await readFile(configPath, 'utf8').catch(() => null)) !== config) {
    writeFileAtomically(configPath, config)
  }
  return path
}

async function removeRetiredLaunchers(binDir: string): Promise<void> {
  const names = await readdir(binDir).catch(() => [])
  await Promise.all(
    names
      .filter(
        (name) =>
          [legacyMachine.windowsCli, cliCommandName(legacyMachine.windowsCli)].some((file) =>
            name.startsWith(`${file}.`)
          ) && name.endsWith(RETIRED_LAUNCHER_SUFFIX)
      )
      // Running retired images remain until a later cleanup.
      .map((name) => rm(join(binDir, name), { force: true }).catch(() => {}))
  )
}
