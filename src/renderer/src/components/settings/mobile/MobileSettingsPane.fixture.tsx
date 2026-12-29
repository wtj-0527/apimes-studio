import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { MobileSettingsPane } from './MobileSettingsPane'

const now = Date.now()
const auth = {
  activeProfileId: 'fixture',
  configured: true,
  state: 'connected',
  persistence: 'memory-only',
  capabilities: {
    flags: { 'relay.use': true },
    refreshedAt: now,
    studioPlan: { trialDays: 7, expiresAt: now + 3 * 86400000 }
  }
} as const
export const ending = defineFixture({
  width: 680,
  store: {
    settings: {
      ...getDefaultSettings('/tmp'),
      uiLanguage: 'zh',
      mobilePairingConnectionMode: 'local-only'
    },
    orcaProfileAuthStatus: auth
  },
  setup() {
    window.api.orcaProfiles.authStatus = async () => auth
    window.api.mobile.listDevices = async () => ({ devices: [] })
  },
  render: () => (
    <ConfirmationDialogProvider>
      <MobileSettingsPane />
    </ConfirmationDialogProvider>
  )
})

/** A phone let in by signing in, listed with Remove; no switch turns that way in off. */
export const signedInPhone = defineFixture({
  ...ending,
  setup() {
    ending.setup?.()
    const phone = { deviceId: 'phone', name: 'Pixel 9', pairedAt: now, lastSeenAt: now }
    window.api.mobile.listDevices = async () => ({ devices: [{ ...phone, signedIn: true }] })
  }
})

/** Signed in with no phone yet: the list still says where one will show up. */
export const noPhoneEnglish = defineFixture({
  ...ending,
  store: { ...ending.store, settings: getDefaultSettings('/tmp') }
})
