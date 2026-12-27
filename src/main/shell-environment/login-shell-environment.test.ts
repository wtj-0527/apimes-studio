import type * as FsPromises from 'node:fs/promises'
import { stat } from 'node:fs/promises'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type * as hydrateShellPath from './hydrate-shell-path'
import {
  _resetHydrateShellPathCache,
  configureWindowsShellPathHydration,
  withLaunchPath
} from './hydrate-shell-path'
import {
  captureLoginShellEnvironment,
  loginShellEnvironmentRevision
} from './login-shell-environment'

vi.mock('./hydrate-shell-path', async (actual) => {
  const module = await actual<typeof hydrateShellPath>()
  return { ...module, withLaunchPath: vi.fn(module.withLaunchPath) }
})

const launchPath = process.env.PATH
let dir: string | null = null

afterEach(() => {
  process.env.PATH = launchPath
  vi.restoreAllMocks()
  _resetHydrateShellPathCache()
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
    dir = null
  }
})

it.skipIf(process.platform === 'win32')(
  'runs the profile on the launch PATH, so profile entries appear once',
  async () => {
    dir = mkdtempSync(join(tmpdir(), 'orca-login-shell-'))
    const rcBin = join(dir, 'rc-bin')
    const orcaSeeded = join(dir, 'orca-seeded-bin')
    const shell = join(dir, 'fake-shell')
    // Stands in for `zsh -ilc`: the "rc file" prepends rcBin, then the command runs.
    writeFileSync(shell, `#!/bin/sh\nexport PATH="${rcBin}:$PATH"\nexec /bin/sh -c "$2"\n`)
    chmodSync(shell, 0o755)
    // Startup hydration already merged the profile's entries and Orca's seeded dirs into process.env.
    process.env.PATH = [rcBin, launchPath, orcaSeeded].join(delimiter)

    const capture = await captureLoginShellEnvironment({ shellOverride: shell })

    expect(capture.status).toBe('captured')
    const segments = capture.env.PATH!.split(delimiter)
    expect(segments.filter((segment) => segment === rcBin)).toHaveLength(1)
    expect(segments[0]).toBe(rcBin)
    expect(segments).toContain(orcaSeeded)
  }
)

it.skipIf(process.platform === 'win32')('a cached read builds no probe env', async () => {
  vi.mocked(withLaunchPath).mockClear()
  const spawner = vi.fn(async () => ({ PATH: '/captured' }))
  const shellOverride = '/bin/cached-read-shell'
  expect((await captureLoginShellEnvironment({ shellOverride, spawner })).status).toBe('captured')
  expect(vi.mocked(withLaunchPath)).toHaveBeenCalledTimes(1)

  await captureLoginShellEnvironment({ shellOverride, spawner })
  await captureLoginShellEnvironment({ shellOverride, spawner, cachedOnly: true })
  expect(spawner).toHaveBeenCalledTimes(1)
  expect(vi.mocked(withLaunchPath)).toHaveBeenCalledTimes(1)
})

function fallbackShellSpawner(fallbackShell: string, primaryWorks: () => boolean) {
  return vi.fn(async (shell: string) => {
    if (shell === fallbackShell) {
      return { APIMES_STUDIO_PROBE: 'fallback-shell' }
    }
    return primaryWorks() ? { APIMES_STUDIO_PROBE: 'primary' } : null
  })
}

it('a fallback-shell probe never replaces a primary capture', async () => {
  const fallbackShell = 'C:\\fallback-a\\powershell.exe'
  configureWindowsShellPathHydration('pwsh.exe', null, fallbackShell)
  let primaryWorks = true
  const spawner = fallbackShellSpawner(fallbackShell, () => primaryWorks)
  expect((await captureLoginShellEnvironment({ spawner })).env.APIMES_STUDIO_PROBE).toBe('primary')
  const revision = loginShellEnvironmentRevision()

  primaryWorks = false
  await captureLoginShellEnvironment({ spawner, startedAfter: Date.now() })

  expect(spawner.mock.calls.map(([shell]) => shell)).toContain(fallbackShell)
  const cached = await captureLoginShellEnvironment({ spawner, cachedOnly: true })
  expect(cached.env.APIMES_STUDIO_PROBE).toBe('primary')
  expect(loginShellEnvironmentRevision()).toBe(revision)
})

it('keepCaptured never reprobes a fallback-shell capture on a polling schedule', async () => {
  const fallbackShell = 'C:\\fallback-b\\powershell.exe'
  configureWindowsShellPathHydration('pwsh.exe', null, fallbackShell)
  const spawner = fallbackShellSpawner(fallbackShell, () => false)
  expect((await captureLoginShellEnvironment({ spawner })).env.APIMES_STUDIO_PROBE).toBe(
    'fallback-shell'
  )
  const probesAtStartup = spawner.mock.calls.length

  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  // An hour of the fastest rate-limit poll (30 s), each reading the env as hostShellEnvironment does.
  for (let poll = 0; poll < 120; poll++) {
    now += 30_000
    await captureLoginShellEnvironment({ spawner, refreshAfterMs: 10_000, keepCaptured: true })
  }

  expect(spawner.mock.calls.length - probesAtStartup).toBe(0)
})

it('recaptures while the primary shell keeps failing reuse the newest attempt within the window', async () => {
  const fallbackShell = 'C:\\fallback-c\\powershell.exe'
  configureWindowsShellPathHydration('pwsh.exe', null, fallbackShell)
  let primaryWorks = true
  const spawner = fallbackShellSpawner(fallbackShell, () => primaryWorks)
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  await captureLoginShellEnvironment({ spawner })
  primaryWorks = false
  spawner.mockClear()

  // recaptureHostShellEnvironment's 10 s window, triggered every 2 s for two minutes.
  for (let trigger = 0; trigger < 60; trigger++) {
    now += 2_000
    await captureLoginShellEnvironment({ spawner, startedAfter: now - 10_000 })
  }

  // One run per 10 s window (12), each spawning the failing primary shell and the fallback shell.
  expect(spawner).toHaveBeenCalledTimes(24)
  const cached = await captureLoginShellEnvironment({ spawner, cachedOnly: true })
  expect(cached.env.APIMES_STUDIO_PROBE).toBe('primary')
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof FsPromises>()
  return { ...original, stat: vi.fn(original.stat) }
})

it('drops only a missing drive-letter SSL_CERT_FILE from a Windows capture', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  const presentFile = await stat(import.meta.filename)
  vi.mocked(stat).mockImplementation(async (path) => {
    if (String(path).includes('present')) {
      return presentFile
    }
    const code = String(path).includes('denied') ? 'EACCES' : 'ENOENT'
    throw Object.assign(new Error(code), { code })
  })
  const capture = async (captured: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> => {
    const result = await captureLoginShellEnvironment({
      shellOverride: `C:\\shells\\${Object.values(captured).join()}\\bash.exe`,
      spawner: async () => ({ KEPT: 'yes', ...captured })
    })
    return result.env
  }

  expect(await capture({ SSL_CERT_FILE: 'C:/conda/ssl/cacert.pem' })).toEqual({ KEPT: 'yes' })
  expect(await capture({ ssl_cert_file: 'd:\\conda\\ssl\\cacert.pem' })).toEqual({ KEPT: 'yes' })
  for (const kept of [
    'C:\\present\\ca.pem',
    'C:\\denied\\ca.pem',
    '\\\\share\\ca.pem',
    '//share/ca.pem',
    'ssl/ca.pem'
  ]) {
    expect(await capture({ SSL_CERT_FILE: kept })).toEqual({ KEPT: 'yes', SSL_CERT_FILE: kept })
  }
})
