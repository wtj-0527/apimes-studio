import { defineFixture } from '../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { DesktopPlugins } from './DesktopPlugins'
import type { ComputerPlugins, DesktopPlugin } from './desktop-plugins'
import { PluginInstallConsent } from '../review/PluginInstallConsent'
import { pluginTrust } from '../presentation/plugin-access-profile'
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
function make(language: 'zh' | 'en', state: 'list' | 'offline' | 'local' | 'pending') {
  const zh = language === 'zh'
  const regia = plugin(
    'Regia',
    zh ? '查看工作区中的任务和运行记录。' : 'Browse workspace tasks and run history.'
  )
  const second = {
    ...plugin('Graphite', zh ? '预览图表与流程图。' : 'Preview diagrams and flowcharts.'),
    version: '2.0.1'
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
    width: 1000,
    interact: () => setRendererUiLanguage(language),
    render: () => (
      <div className="p-6">
        <DesktopPlugins
          computers={computers}
          installed={[]}
          listings={[]}
          sources={[]}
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
