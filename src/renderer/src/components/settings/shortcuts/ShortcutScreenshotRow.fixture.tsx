import { defineFixture } from '../../../component-fixtures/component-fixture'
import { stubScreenshotBridge } from '../../../component-fixtures/screenshot-bridge-stub'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { UiLanguage } from '#shared/i18n/ui-language'
import type { ScreenshotShortcutStatus } from '#shared/screenshot/screenshot-contract'
import { ShortcutsPane } from './ShortcutsPane'

function row(status: ScreenshotShortcutStatus, language: UiLanguage = 'zh') {
  return defineFixture({
    width: 820,
    store: { settingsSearchQuery: 'screenshot' },
    setup: () => stubScreenshotBridge(status),
    render: () => <ShortcutsPane />,
    interact: async () => {
      await setRendererUiLanguage(language)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  })
}

export const active = row('active')
export const taken = row('taken')
export const activeEnglish = row('active', 'en')
export const takenEnglish = row('taken', 'en')
