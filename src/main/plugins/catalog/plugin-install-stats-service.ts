import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parsePluginInstallStats } from '../../../shared/plugins/catalog/plugin-install-stats'

const PLUGIN_INSTALL_STATS_MAX_BYTES = 2 * 1024 * 1024

/** Existing public counts are display-only. Never contact a stats provider. */
export class PluginInstallStatsService {
  private readonly filePath: string
  private counts?: Promise<Record<string, number>>

  constructor(options: { pluginsDataDir: string }) {
    this.filePath = join(options.pluginsDataDir, 'plugin-install-stats.json')
  }

  getInstallCounts(): Promise<Record<string, number>> {
    return (this.counts ??= this.readCache())
  }

  private async readCache(): Promise<Record<string, number>> {
    try {
      if ((await stat(this.filePath)).size > PLUGIN_INSTALL_STATS_MAX_BYTES) {
        throw new Error('cached plugin install counts exceed their size limit')
      }
      return parsePluginInstallStats(JSON.parse(await readFile(this.filePath, 'utf8'))).installs
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        console.warn('[plugins] ignoring invalid cached plugin install counts:', error)
      }
      return {}
    }
  }
}
