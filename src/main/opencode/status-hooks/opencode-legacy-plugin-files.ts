// Mes fork layer (docs/mes/FORK.md): the status plugin is `apimes-studio-opencode-status.js` (and
// `…opencode2…`) in APIMes Studio. A plugins folder that still holds the `orca-…` copy an earlier
// build wrote would load the plugin twice, so installing the current one takes the old copy (and
// its TUI folder) away. Asynchronous: until it lands, a status event can arrive twice.
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { openCodeTuiPluginDirName } from '../../../shared/agent-launch/plugins/opencode/opencode-tui-plugin-install'
import { LEGACY_OPENCODE_PLUGIN_FILES } from './overlay-dir-names'

export function removeLegacyOpenCodePlugins(pluginsDir: string, pluginFileName: string): void {
  if (LEGACY_OPENCODE_PLUGIN_FILES.includes(pluginFileName)) {
    return
  }
  for (const name of LEGACY_OPENCODE_PLUGIN_FILES) {
    for (const path of [join(pluginsDir, name), join(pluginsDir, openCodeTuiPluginDirName(name))]) {
      void rm(path, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
