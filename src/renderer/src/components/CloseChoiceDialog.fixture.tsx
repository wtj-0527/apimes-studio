import { defineFixture } from '../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { CloseChoiceDialog } from './CloseChoiceDialog'
function make(language: 'zh' | 'en' | 'de', width: number) {
  return defineFixture({
    width,
    interact: () => setRendererUiLanguage(language),
    render: () => (
      <div style={{ height: 540 }}>
        <CloseChoiceDialog choice={{ cancel() {}, async confirm() {} }} />
      </div>
    )
  })
}
export const chinese = make('zh', 720)
export const english = make('en', 720)
export const narrow = make('zh', 360)
export const long = make('de', 360)
