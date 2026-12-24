import { expect, it } from 'vitest'
import { matchesPluginSearch, pluginListEntryFromInstalled } from '../list/plugin-list-entries'
import { localizeDescriptions, pluginDescription } from './apimes-plugin-descriptions'

it('localizes manifest text by plugin key and keeps the installed entry searchable in both languages', () => {
  const pluginKey = 'example.git'
  const data = {
    [pluginKey]: { description: { text: '提交图' }, fullDescription: { text: '提交图和工作树' } }
  }
  const description = 'Commit graph and worktrees'
  const installed = pluginListEntryFromInstalled({
    pluginKey,
    description,
    name: 'Git',
    publisher: 'example',
    version: '1.0.0',
    status: 'running',
    consentFingerprint: null,
    needsReconsent: false,
    isDev: false,
    official: false,
    bundled: false,
    capabilities: [],
    panels: [],
    commands: [],
    hasWorker: false,
    restarts: 0
  })
  const [entry] = localizeDescriptions([installed], data)
  expect(entry.description).toBe('提交图')
  expect(matchesPluginSearch(entry, '提交图')).toBe(true)
  expect(matchesPluginSearch(entry, 'worktrees')).toBe(true)
  expect(pluginDescription(data, pluginKey, description, 'full')).toBe('提交图和工作树')
  expect(pluginDescription(data, pluginKey, 'Updated description', 'full')).toBe('提交图和工作树')
  expect(
    pluginDescription(
      { [pluginKey]: { description: data[pluginKey].description } },
      pluginKey,
      description,
      'full'
    )
  ).toBe('提交图')
  expect(pluginDescription(data, 'example.new', description, 'full')).toBe(description)
})
