import { it, expect } from 'vitest'
import { testPluginManifest } from '../../plugin-service.test-fixture'
import { buildPluginWorkerSpawnSpec } from './plugin-worker-spawn-spec'

it('does not admit a restricted plugin to the worker with filesystem compatibility even with a stale entry', () => {
  const manifest = testPluginManifest({ id: 'demo', main: 'worker.js' })
  const plugin = {
    pluginKey: 'samples.demo',
    rootDir: '/fixture',
    isDev: false,
    consentFingerprint: 'fixture',
    contentHash: null,
    manifest
  }
  expect(buildPluginWorkerSpawnSpec(plugin, []).mainEntry).toBe('worker.js')
  for (const execution of ['data', 'declarative', 'sandboxed-ui'] as const) {
    expect(() =>
      buildPluginWorkerSpawnSpec(
        { ...plugin, manifest: { ...manifest, manifestVersion: 2, execution } },
        []
      )
    ).toThrow()
  }
})
