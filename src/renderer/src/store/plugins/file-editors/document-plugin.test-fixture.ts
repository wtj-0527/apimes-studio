import type { PluginHostListEntry } from '#shared/plugins/plugin-list-entry'

/** An enabled plugin whose editor opens .docx and .png files. */
export const documentPlugin = (id: string): PluginHostListEntry => ({
  pluginKey: `acme.${id}`,
  name: id,
  publisher: 'acme',
  version: '1.0.0',
  consentFingerprint: null,
  needsReconsent: false,
  isDev: false,
  official: false,
  bundled: false,
  capabilities: [],
  hasWorker: false,
  restarts: 0,
  status: 'idle',
  panels: [],
  commands: [],
  customEditors: [
    {
      id,
      title: id,
      extensions: ['.docx', '.png'],
      filenames: [],
      priority: 'default',
      contentKind: 'bytes'
    }
  ]
})
