import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import {
  getAppEnvironment,
  setAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'
import {
  getInstalledBunAotRuntimePath,
  setInstalledBunAotRuntimePath
} from '../../../../shared/runtime/desktop-bun-aot-runtime'
import { PluginService } from '../../plugin-service'
import { installTestPlugin } from '../../plugin-service.test-fixture'
import { installPluginHookRunner } from '../../hooks/plugin-hook-participants'
import { setPluginHookRunner } from '../../hooks/plugin-hook-dispatch'
import { injectTerminalLaunchEnv } from '../../../ipc/pty/spawn/terminal-project-env'
import { sealStructuredSessionChildAsync } from '../../../runtime/agent-session/environment/structured-session-child-env'
import { prepareAgentPluginCli } from './apimes-plugin-cli'

it.skipIf(process.platform === 'win32')(
  'prepares concurrent first launches without a worker and runs the bundled script fallback without Node',
  async () => {
    const original = getAppEnvironment()
    const priorRuntime = getInstalledBunAotRuntimePath()
    const profile = await mkdtemp(join(tmpdir(), "plugin's profile "))
    const runtime = join(profile, 'compiled runtime')
    let approved = true
    const plugin = await installTestPlugin(
      profile,
      {
        id: 'driver',
        main: 'worker.js',
        capabilities: [{ kind: 'agent:launch' }],
        contributes: { hooks: [{ event: 'agent.launch.before' }, { event: 'agent.prompt.before' }] }
      },
      { 'worker.js': 'export default async function () {}' }
    )
    const service = new PluginService({
      userDataPath: profile,
      hostVersion: '1.4.321',
      isPluginSystemEnabled: () => true,
      getDisabledPlugins: () => (approved ? [] : [plugin.pluginKey]),
      getPluginConsents: () => ({ [plugin.pluginKey]: plugin.consentFingerprint }),
      getDevPluginPaths: () => []
    })
    try {
      await writeFile(runtime, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 })
      setApimesUpstreamTestMode(false)
      setInstalledBunAotRuntimePath(runtime)
      setAppEnvironment({ ...original, getPath: () => profile, getCliLauncherPath: () => runtime })
      expect(prepareAgentPluginCli()).toBeUndefined()
      installPluginHookRunner(service)
      const discovery = service.initialize()
      const terminal: Record<string, string> = { APIMES_STUDIO_TERMINAL_HANDLE: 'term_first' }
      const start = injectTerminalLaunchEnv(undefined, {
        env: terminal,
        spawnOptions: { env: terminal },
        worktreeId: undefined,
        localDaemonAgent: true
      })
      const chat = sealStructuredSessionChildAsync({
        sessionId: 'first',
        spawnToken: 'fixture',
        env: {},
        inheritedEnvToDelete: []
      })
      const [, child] = await Promise.all([start, chat, discovery])
      expect(terminal.AGENT_TEAM_NODE).toBeTruthy()
      expect(child.commandEnv.AGENT_TEAM_NODE).toBe(terminal.AGENT_TEAM_NODE)
      expect(child.env.AGENT_TEAM_NODE).toBe(terminal.AGENT_TEAM_NODE)
      const { stdout } = await promisify(execFile)(
        terminal.AGENT_TEAM_NODE,
        ['/a b/script.cjs', 'two words'],
        { env: { PATH: profile, APIMES_STUDIO_BACKGROUND_LAUNCH: '1' } }
      )
      expect(stdout.split('\n')).toEqual([
        '--apimes-studio-internal-child',
        'run-script',
        '/a b/script.cjs',
        'two words',
        ''
      ])
      expect(prepareAgentPluginCli()).toBeUndefined()
      approved = false
      const next: Record<string, string> = { APIMES_STUDIO_TERMINAL_HANDLE: 'term_next' }
      await injectTerminalLaunchEnv(undefined, {
        env: next,
        spawnOptions: { env: next },
        worktreeId: undefined,
        localDaemonAgent: true
      })
      expect(next).toEqual({ APIMES_STUDIO_TERMINAL_HANDLE: 'term_next' })
      await service.reconcileActivationState()
      approved = true
      await service.reconcileActivationState()
      await injectTerminalLaunchEnv(undefined, {
        env: next,
        spawnOptions: { env: next },
        worktreeId: undefined,
        localDaemonAgent: true
      })
      expect(next.AGENT_TEAM_NODE).toBe(terminal.AGENT_TEAM_NODE)
    } finally {
      setPluginHookRunner(null)
      await service.dispose()
      setInstalledBunAotRuntimePath(priorRuntime)
      setAppEnvironment(original)
      setApimesUpstreamTestMode(true)
      await rm(profile, { recursive: true, force: true })
    }
  }
)
