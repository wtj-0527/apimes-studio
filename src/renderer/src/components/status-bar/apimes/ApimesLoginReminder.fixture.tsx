import { defineFixture } from '@/component-fixtures/component-fixture'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { ApimesLoginStep } from '../../onboarding/ApimesLoginStep'
import { ApimesAccountsSection } from '../../settings/accounts/providers/ApimesAccountsSection'
import { ApimesLoginReminder } from './ApimesLoginReminder'

function login(
  view: 'code' | 'loading' | 'failed' | 'settings' | 'onboarding',
  language: 'zh' | 'en' = 'zh'
) {
  const settings = view === 'settings'
  const onboarding = view === 'onboarding'
  return defineFixture({
    width: onboarding ? 1280 : settings ? 720 : 360,
    setup() {
      let fail = view === 'failed'
      Object.assign(window.api, {
        apimes: {
          getStatus: async () => ({ connected: false }),
          pollDeviceLogin: async () => ({ state: 'approved', status: { connected: true } }),
          startDeviceLogin: async () => {
            if (fail) {
              fail = false
              throw new Error('Fixture sign-in failed')
            }
            if (view === 'loading') {
              return new Promise(() => {})
            }
            return {
              userCode: 'Q7FK-2M9P',
              verificationUriComplete: '',
              interval: view === 'failed' ? 0 : 300,
              expiresIn: 600
            }
          }
        }
      })
    },
    render: () =>
      settings ? (
        <div className="settings-view-shell p-6">
          <ApimesAccountsSection />
        </div>
      ) : onboarding ? (
        <div className="h-screen">
          <ApimesLoginStep onContinue={() => {}} />
        </div>
      ) : (
        <div className="flex h-72 items-end p-4">
          <ApimesLoginReminder
            refresh={() => {}}
            chipClass="flex items-center gap-1 px-1 text-xs"
          />
        </div>
      ),
    async interact(frame) {
      await i18n.changeLanguage(await loadRendererUiLanguage(language))
      const buttons = frame.querySelectorAll('button')
      buttons[settings ? 1 : onboarding ? buttons.length - 1 : 0].click()
    }
  })
}
export const chinese = login('code')
export const english = login('code', 'en')
export const loading = login('loading')
export const failed = login('failed')
export const onboarding = login('onboarding')
export const settings = login('settings')
