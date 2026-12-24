// apimes-rename: keep plugin CLI protocol
import fs from 'node:fs'
import promises from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'
import { getRuntimeMetadataPath } from '../../../../shared/remote-runtime/bootstrap/runtime-bootstrap'

const probes = ['exists', 'access', 'stat', 'lstat', 'realpath']
const reads = [...probes, 'readdir', 'readFile', 'open', 'createReadStream']

function knownLocations(home: string, profile: string, resources?: string) {
  const metadata = [profile]
  const cli: string[] = []
  if (process.platform === 'darwin') {
    cli.push('/usr/local/bin/orca', '/opt/homebrew/bin/orca')
    metadata.push(join(home, 'Library', 'Application Support', 'orca'))
    for (const root of ['/Applications', join(home, 'Applications')]) {
      cli.push(join(root, 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'))
    }
  } else if (process.platform === 'win32') {
    metadata.push(join(home, 'AppData', 'Roaming', 'orca'))
    if (process.env.APPDATA) {
      metadata.push(join(process.env.APPDATA, 'orca'))
    }
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    cli.push(join(local, 'Programs', 'orca', 'resources', 'bin', 'orca.exe'))
    if (process.env.ProgramFiles) {
      cli.push(join(process.env.ProgramFiles, 'Orca', 'resources', 'bin', 'orca.exe'))
    }
  } else {
    metadata.push(join(home, '.config', 'orca'))
    cli.push(
      '/usr/bin/orca-ide',
      '/usr/local/bin/orca-ide',
      join(profile, 'linux-orca-cli-shim', 'orca'),
      join(home, '.local', 'bin', 'orca-ide')
    )
    for (const root of [
      '/opt/Orca/resources',
      '/opt/orca-ide/resources',
      '/opt/orca/resources',
      '/usr/lib/orca-ide'
    ]) {
      cli.push(join(root, 'bin', 'orca'), join(root, 'bin', 'orca-ide'))
    }
  }
  if (resources) {
    cli.push(join(resources, 'bin', process.platform === 'win32' ? 'orca.exe' : 'orca'))
    if (process.platform === 'linux') {
      cli.push(join(resources, 'bin', 'orca-ide'))
    }
  }
  return {
    metadata: new Set(metadata.map((dir) => key(join(dir, 'orca-runtime.json')))),
    cli: new Set(cli.map(key))
  }
}

function key(path: string): string {
  return process.platform === 'win32' ? path.replaceAll('/', '\\').toLowerCase() : path
}

const extraReadFlags =
  fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK | fs.constants.O_DIRECTORY | fs.constants.O_SYNC

function readOnly(flags: unknown): boolean {
  if (typeof flags === 'number') {
    return (
      Number.isSafeInteger(flags) &&
      flags >= 0 &&
      flags <= 0x7fffffff &&
      (flags & ~extraReadFlags) === fs.constants.O_RDONLY
    )
  }
  return flags === undefined || flags === 'r' || flags === 'rs' || flags === 'sr'
}

function safeOptions(method: string, args: unknown[]): boolean {
  const options = args[1]
  if (method === 'open') {
    return readOnly(options)
  }
  if (method === 'access') {
    return typeof options !== 'number' || !(options & fs.constants.W_OK)
  }
  if (
    (method === 'readFile' || method === 'createReadStream') &&
    typeof options === 'object' &&
    options !== null
  ) {
    const field = method === 'readFile' ? 'flag' : 'flags'
    const flags: unknown = Reflect.get(options, field)
    if (!readOnly(flags)) {
      return false
    }
    // Pin the checked flag even if the caller supplied a getter.
    args[1] = { ...options, [field]: flags ?? 'r' }
  }
  return true
}

export function pluginReadResolver(
  home: string,
  profile: string,
  bots: string,
  launcher: string | undefined,
  resources?: string
) {
  const locations = knownLocations(home, profile, resources)
  const botRoot = join(home, '.orca', 'bots')
  const rootKey = key(botRoot)
  const prefix = rootKey + sep
  const runtime = getRuntimeMetadataPath(profile)
  return (method: string, args: unknown[]): void => {
    const file = args[0]
    if (
      typeof file !== 'string' ||
      (!file.includes('orca') && process.platform !== 'win32' && !file.includes('Orca.app'))
    ) {
      return
    }
    const path = key(file)
    let target: string
    if (locations.metadata.has(path)) {
      target = runtime
    } else if (path === rootKey) {
      target = bots
    } else if (path.startsWith(prefix)) {
      const suffix = file.slice(prefix.length)
      if (suffix.split(/[\\/]/).includes('..')) {
        return
      }
      target = join(bots, suffix)
    } else if (launcher && probes.includes(method) && locations.cli.has(path)) {
      target = launcher
    } else {
      return
    }
    if (safeOptions(method, args)) {
      args[0] = target
    }
  }
}

export function bindPluginFiles(
  profile: string,
  bots: string,
  launcher: string | undefined,
  resources?: string
): void {
  const resolve = pluginReadResolver(homedir(), profile, bots, launcher, resources)
  function patch(api: object, name: string, method: string) {
    const original = Reflect.get(api, name)
    if (typeof original !== 'function') {
      return
    }
    const wrapped = (...args: unknown[]) => {
      resolve(method, args)
      return Reflect.apply(original, api, args)
    }
    if (original.native) {
      Object.assign(wrapped, { native: original.native })
      patch(wrapped, 'native', method)
    }
    if (name === 'exists') {
      Object.defineProperty(wrapped, promisify.custom, {
        value: (path: unknown) => new Promise((done) => wrapped(path, done))
      })
    }
    Object.assign(api, { [name]: wrapped })
  }
  for (const method of reads) {
    patch(fs, method, method)
    patch(fs, `${method}Sync`, method)
    patch(promises, method, method)
  }
  syncBuiltinESMExports()
}
