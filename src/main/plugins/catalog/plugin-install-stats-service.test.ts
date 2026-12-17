import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PluginInstallStatsService } from './plugin-install-stats-service'
import { PLUGIN_KILL_LIST_URL, PluginKillListService } from './plugin-kill-list-service'

it('keeps popularity offline while persisting revocations even for popular plugins', async () => {
  const pluginsDataDir = await mkdtemp(join(tmpdir(), 'plugin-revocations-'))
  const pluginKey = 'acme.syntax'
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(String(url))
    return Response.json({
      version: 1,
      generatedAt: '2025-01-01T00:00:00Z',
      plugins: [{ pluginKey, reason: 'unsafe' }]
    })
  })
  try {
    expect(await new PluginInstallStatsService({ pluginsDataDir }).getInstallCounts()).toEqual({})
    await writeFile(
      join(pluginsDataDir, 'plugin-install-stats.json'),
      JSON.stringify({
        schemaVersion: 1,
        generatedAt: null,
        plugins: { [pluginKey]: { installs: 100000 } }
      })
    )
    const stats = new PluginInstallStatsService({ pluginsDataDir })
    expect(await stats.getInstallCounts()).toEqual({ [pluginKey]: 100000 })
    const safety = new PluginKillListService({ pluginsDataDir })
    await safety.refresh()
    const restarted = new PluginKillListService({ pluginsDataDir })
    await restarted.initialize()
    expect(restarted.find(pluginKey)?.reason).toBe('unsafe')
    expect(requests).toEqual([PLUGIN_KILL_LIST_URL])
  } finally {
    vi.unstubAllGlobals()
    await rm(pluginsDataDir, { recursive: true, force: true })
  }
})
