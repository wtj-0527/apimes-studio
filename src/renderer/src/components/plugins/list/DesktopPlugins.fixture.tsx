import { defineFixture } from '../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { DesktopPlugins } from './DesktopPlugins'
import type { ComputerPlugins, DesktopPlugin } from './desktop-plugins'
import { PluginInstallConsent } from '../review/PluginInstallConsent'
import { pluginTrust } from '../../../store/plugins/installation/plugin-access-profile'
import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'
function plugin(name: string, description: string): DesktopPlugin {
  return {
    pluginKey: `studio.${name.toLowerCase()}`,
    name,
    description,
    version: '1.4.2',
    isDev: false,
    source: {
      kind: 'git',
      url: `https://example.com/studio/${name}`,
      resolvedCommit: 'a'.repeat(40),
      contentHash: 'b'.repeat(64)
    }
  }
}
function make(
  language: 'zh' | 'en',
  state: 'list' | 'offline' | 'local' | 'pending' | 'refreshing' | 'failed' | 'ready',
  width = 1000
) {
  const zh = language === 'zh'
  const regia = plugin(
    'Regia',
    zh ? '查看工作区中的任务和运行记录。' : 'Browse workspace tasks and run history.'
  )
  const second = {
    ...plugin('Graphite', zh ? '预览图表与流程图。' : 'Preview diagrams and flowcharts.'),
    version: '2.0.1'
  }
  const catalog = { kind: 'git' as const, url: 'https://example.com/studio/catalog', ref: 'main' }
  const catalogRows = ['refreshing', 'failed', 'ready'].includes(state)
  const rows = [regia, second]
  if (catalogRows) {
    for (const row of rows) {
      if (row.source) {
        row.source = {
          ...row.source,
          kind: 'marketplace',
          marketplace: { reference: catalog.url, ref: catalog.ref }
        }
      }
    }
  }
  const computers: ComputerPlugins[] = [
    {
      name: zh ? '设计室 · MacBook Pro' : 'Design · MacBook Pro',
      id: 'one',
      plugins:
        state === 'local'
          ? [
              { ...regia, isDev: true },
              { ...second, source: undefined }
            ]
          : [regia, second]
    }
  ]
  if (state === 'offline') {
    computers.push({
      name: zh ? '家里的电脑' : 'Home PC',
      id: 'two',
      plugins: [],
      issue: 'offline'
    })
  }
  if (state === 'list') {
    computers.push({
      name: zh ? '家里的电脑' : 'Home PC',
      id: 'two',
      plugins: [plugin('Outline', zh ? '快速浏览文档目录。' : 'Navigate document outlines.')]
    })
  }
  return defineFixture({
    width,
    interact: () => setRendererUiLanguage(language),
    render: () => (
      <div className="p-6">
        <DesktopPlugins
          computers={computers}
          installed={[]}
          retry={async () => {}}
          listings={
            catalogRows
              ? rows.map((row) => ({
                  marketplaceSourceId: 'studio',
                  marketplaceCommit: 'a'.repeat(40),
                  marketplaceName: 'Studio',
                  marketplaceOwner: 'studio',
                  pluginKey: row.pluginKey,
                  name: row.name,
                  version: row.version,
                  description: row.description,
                  source: { kind: 'git', url: row.source!.url, ref: 'main' },
                  categories: [],
                  official: false,
                  bundled: false
                }))
              : []
          }
          sources={
            catalogRows
              ? [
                  {
                    id: 'studio',
                    source: catalog,
                    addedAt: 0,
                    official: false,
                    refreshing: state === 'refreshing',
                    stale: state === 'failed',
                    marketplace: {
                      name: 'Studio',
                      owner: 'studio',
                      resolvedCommit: 'a'.repeat(40),
                      fetchedAt: 0
                    }
                  }
                ]
              : []
          }
          install={{
            phaseOf: (key) =>
              state === 'pending' && key === 'studio.regia' ? { kind: 'installing' } : null,
            install: async () => {}
          }}
          onInstalled={async () => {}}
        />
      </div>
    )
  })
}
export const zhRefreshing = make('zh', 'refreshing', 920)
export const zhFailed = make('zh', 'failed', 920)
export const zhReady = make('zh', 'ready', 920)
export const enRefreshing = make('en', 'refreshing', 920)
export const enFailed = make('en', 'failed', 920)
export const enReady = make('en', 'ready', 920)
export const narrowRefreshing = make('zh', 'refreshing', 390)
export const narrowFailed = make('zh', 'failed', 390)
export const narrowReady = make('zh', 'ready', 390)
export const chinese = make('zh', 'list')
export const english = make('en', 'list')
export const installing = make('zh', 'pending')
export const unavailable = make('zh', 'local')
export const offline = make('zh', 'offline')
function Consent() {
  const t = useTranslate()
  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">Regia</h2>
        <Button variant="ghost">
          {t('auto.components.settings.PluginInstallConsent.keepOff', 'Keep off')}
        </Button>
        <Button>{t('auto.components.settings.PluginConsentDialog.enable', 'Enable plugin')}</Button>
      </div>
      <PluginInstallConsent
        trust={pluginTrust({ execution: 'trusted-worker', points: null, hasWorker: true })}
        capabilities={[]}
        shortcuts={[]}
        installed={null}
        official={false}
        publisher="studio"
        changed={false}
      />
    </div>
  )
}
export const permissions = defineFixture({
  width: 760,
  interact: () => setRendererUiLanguage('zh'),
  render: () => <Consent />
})
