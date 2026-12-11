// Mes fork layer (docs/mes/FORK.md): APIMes Studio builds before the rename installed their agent
// integrations under Orca's names (`orca-status` Hermes plugin, `orca-agent-status.ts` Amp plugin,
// `orca-status-hooks` Claude plugin folder). Installing under the new names removes those copies
// so an agent never reports twice. An installed Orca uses the same old names, so only a copy that
// reads this app's own environment variables (`APIMES_STUDIO_…`) is removed.
import { readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { orcaFileNames } from '../../shared/branding/mes-machine-names'
import { updateConfigContent } from '../hermes/hermes-config-yaml'

const OWN_ENV_PREFIX = 'APIMES_STUDIO_'

function legacyName(name: string): string | null {
  return orcaFileNames(name)[1] ?? null
}

async function isOwnLegacyFile(path: string): Promise<boolean> {
  const content = await readFile(path, 'utf8').catch(() => null)
  return content !== null && content.includes(OWN_ENV_PREFIX)
}

/** `<userData>/claude-hook-plugin/orca-status-hooks`: inside this app's own data folder. */
export async function removeLegacyClaudeHookPlugin(userDataPath: string): Promise<void> {
  const legacy = legacyName('orca-status-hooks')
  if (legacy) {
    await rm(join(userDataPath, 'claude-hook-plugin', legacy), { recursive: true, force: true })
  }
}

/** `~/.config/amp/plugins/orca-agent-status.ts` this app wrote. */
export async function removeLegacyAmpPlugin(pluginsDir: string): Promise<void> {
  const legacy = legacyName('orca-agent-status.ts')
  if (legacy && (await isOwnLegacyFile(join(pluginsDir, legacy)))) {
    await rm(join(pluginsDir, legacy), { force: true })
  }
}

/** Removes this app's `<home>/plugins/orca-status` and its `plugins.enabled` entry. */
async function removeOwnLegacyHermesPlugin(home: string): Promise<void> {
  const legacy = legacyName('orca-status')
  if (!legacy || !(await isOwnLegacyFile(join(home, 'plugins', legacy, '__init__.py')))) {
    return
  }
  await rm(join(home, 'plugins', legacy), { recursive: true, force: true })
  // config.yaml may be a symlink into a dotfiles repo: edit the file it points at.
  const configPath = await realpath(join(home, 'config.yaml')).catch(() => null)
  const content = configPath ? await readFile(configPath, 'utf8').catch(() => null) : null
  if (!configPath || content === null) {
    return
  }
  const next = updateConfigContent(content, (config) => {
    const plugins = config.plugins
    if (typeof plugins !== 'object' || plugins === null || Array.isArray(plugins)) {
      return config
    }
    const enabled = 'enabled' in plugins ? plugins.enabled : undefined
    if (!Array.isArray(enabled) || !enabled.includes(legacy)) {
      return config
    }
    return {
      ...config,
      plugins: { ...plugins, enabled: enabled.filter((name) => name !== legacy) }
    }
  })
  if (next.content !== null && next.content !== content) {
    await writeFile(configPath, next.content)
  }
}

/** The Hermes home and each named profile under it. */
export async function removeOwnLegacyHermesPlugins(root: string): Promise<void> {
  const profiles = await readdir(join(root, 'profiles')).catch(() => [])
  for (const home of [root, ...profiles.map((name) => join(root, 'profiles', name))]) {
    await removeOwnLegacyHermesPlugin(home).catch((error: unknown) => {
      console.warn(`[mes] could not remove the old Hermes plugin in ${home}:`, error)
    })
  }
}
