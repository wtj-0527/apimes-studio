import { expect, it } from 'vitest'
import { testPluginManifest } from '../plugin-service.test-fixture'
import { createPluginHookRunner } from './plugin-hook-participants'

it('requires both hooks and launch access on the same currently approved worker', () => {
  function plugin(id: string, events: string[], launchAccess = true) {
    return {
      pluginKey: `samples.${id}`,
      rootDir: id,
      isDev: false,
      consentFingerprint: id,
      contentHash: null,
      manifest: testPluginManifest({
        id,
        main: 'worker.mjs',
        capabilities: launchAccess ? [{ kind: 'agent:launch' }] : [],
        contributes: { hooks: events.map((event) => ({ event })) }
      })
    }
  }
  const launch = 'agent.launch.before'
  const prompt = 'agent.prompt.before'
  const plugins = [
    plugin('launcher', [launch]),
    plugin('editor', [prompt]),
    plugin('observer', [launch, prompt], false)
  ]
  let approved = false
  const runner = createPluginHookRunner({
    plugins: () => plugins,
    isEnabled: () => true,
    isRuntimeApproved: (candidate) => candidate.pluginKey !== 'samples.driver' || approved,
    ensureWorker: async () => {
      throw new Error('No worker should start')
    },
    logWarning: () => () => {}
  })
  expect(runner.needsAgentCli?.()).toBe(false)
  plugins.push(plugin('driver', [launch, prompt]))
  expect(runner.needsAgentCli?.()).toBe(false)
  approved = true
  expect(runner.needsAgentCli?.()).toBe(true)
  approved = false
  expect(runner.needsAgentCli?.()).toBe(false)
  plugins.pop()
  approved = true
  expect(runner.needsAgentCli?.()).toBe(false)
})
