import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { agentStartupCommand } from '../../runtime/rpc/startup/legacy-agent-teams-command'
import { buildWindowsCliLauncherConfig, prepareOrcadCliLauncher } from './orcad-cli-launcher'
import { buildUnixCliLauncher } from '../../cli/launchers/cli-dev-launcher'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => {
  setApimesUpstreamTestMode(true)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('publishes only the branded launcher and removes only generated predecessors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'apimes-cli-'))
  const bin = join(root, 'cli/bin')
  const entry = join(root, 'out/cli/index.js')
  try {
    vi.stubEnv('APIMES_STUDIO_USER_DATA', root)
    await mkdir(join(root, 'out/cli'), { recursive: true })
    await writeFile(entry, '')
    await mkdir(bin, { recursive: true })
    await writeFile(
      join(bin, 'orca'),
      buildUnixCliLauncher('/old/node', '/old/out/cli/index.js', root, 'node')
    )
    await writeFile(join(bin, 'orca-ide'), 'foreign')
    await mkdir(join(bin, 'apimes'))
    await expect(prepareOrcadCliLauncher(root, 'linux')).rejects.toThrow()
    expect(await readdir(bin)).toContain('orca')
    await rm(join(bin, 'apimes'), { recursive: true })
    await prepareOrcadCliLauncher(root, 'linux')
    expect(await readFile(join(bin, 'orca-ide'), 'utf8')).toBe('foreign')
    expect(await readdir(bin)).not.toContain('orca')
    await writeFile(join(bin, 'orca-ide'), await readFile(join(bin, 'apimes')))
    await prepareOrcadCliLauncher(root, 'linux')
    expect(await readdir(bin)).toEqual(['apimes'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
it('publishes the Windows image and config before retiring the old pair', async () => {
  const root = await mkdtemp(join(tmpdir(), 'apimes-cli-'))
  try {
    vi.stubEnv('APIMES_STUDIO_USER_DATA', root)
    const bin = join(root, 'cli/bin')
    const entry = join(root, 'out/cli/index.js')
    for (const dir of [bin, join(root, 'out/cli'), join(root, 'bin')]) {
      await mkdir(dir, { recursive: true })
    }
    await writeFile(entry, '')
    const image = 'MZ\0APIMES_STUDIO_WINDOWS_PACKAGED_CLI_LAUNCHER\0orca-launcher.cfg'
    await writeFile(join(root, 'bin/apimes.exe'), image)
    await writeFile(join(bin, 'orca.exe'), image)
    await writeFile(
      join(bin, 'orca-launcher.cfg'),
      buildWindowsCliLauncherConfig('node', entry, root)
    )
    await prepareOrcadCliLauncher(root, 'win32')
    expect((await readdir(bin)).sort()).toEqual(['apimes-launcher.cfg', 'apimes.exe'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('uses one Teams command across desktop, remote Linux and WSL', async () => {
  vi.resetModules()
  const { getTuiAgentLaunchCommand, TUI_AGENT_CONFIG } =
    await import('../../../shared/agent-launch/catalog/tui-agent-config')
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    for (const isRemote of [false, true]) {
      expect(
        getTuiAgentLaunchCommand(TUI_AGENT_CONFIG['claude-agent-teams'], platform, { isRemote })
      ).toBe('apimes claude-teams')
    }
  }
})
it('translates only legacy Teams creation heads', () => {
  const request = {
    launchAgent: 'claude-agent-teams',
    startupCommandDelivery: 'shell-ready',
    command: `FOO="x y" 'orca-ide' claude-teams --prompt "orca"`
  }
  expect(agentStartupCommand(request)).toBe(`FOO="x y" 'apimes' claude-teams --prompt "orca"`)
  expect(agentStartupCommand({ ...request, launchConfig: { agentCommand: 'custom' } })).toBe(
    request.command
  )
  expect(agentStartupCommand({ command: request.command })).toBe(request.command)
  for (const command of [
    'echo orca claude-teams',
    'orca other',
    'orca claude-teams-x',
    './orca claude-teams',
    'orca-extra claude-teams'
  ]) {
    expect(agentStartupCommand({ ...request, command })).toBe(command)
  }
})
