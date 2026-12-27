import { installedVersion } from '../installed-version'
import * as SecureStore from 'expo-secure-store'
import { AppState, Platform } from 'react-native'
import { ApimesAppAttestation } from '../../modules/apimes-app-attestation/src'
import { createAppAttestation, type AttestationNative } from './app-attestation'
import { setAppTokenSource } from './app-token-source'
import { createPhoneInstallId } from './phone-install-id'
import { randomBytes } from '../transport/encryption/e2ee'

const STORE_KEY = 'apimes-app-token'
const INSTALL_ID_KEY = 'apimes-phone-install-id'

function nativeAttestation(): AttestationNative | null {
  const module = ApimesAppAttestation
  if (!module || !module.isSupported()) {
    return null
  }
  if (Platform.OS === 'ios' && module.attestIos) {
    return { platform: 'ios', attest: module.attestIos }
  }
  if (Platform.OS === 'android' && module.attestAndroid) {
    return { platform: 'android', attest: module.attestAndroid }
  }
  return null
}

/** APIMes fork layer: this install's APIMes app token (app-attestation.ts). */
export const appAttestation = createAppAttestation({
  native: nativeAttestation(),
  appVersion: installedVersion(),
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  load: async () => {
    const raw = await SecureStore.getItemAsync(STORE_KEY)
    return raw ? JSON.parse(raw) : null
  },
  save: (token) =>
    token
      ? SecureStore.setItemAsync(STORE_KEY, JSON.stringify(token))
      : SecureStore.deleteItemAsync(STORE_KEY),
  subscribeForeground: (onForeground) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        onForeground()
      }
    })
    return () => subscription.remove()
  }
})

/** APIMes fork layer: this install's lasting random id (phone-install-id.ts). */
export const phoneInstallId = createPhoneInstallId({
  load: () => SecureStore.getItemAsync(INSTALL_ID_KEY),
  save: (id) => SecureStore.setItemAsync(INSTALL_ID_KEY, id),
  randomBytes,
  stable: () =>
    Platform.OS === 'android' ? (ApimesAppAttestation?.stableInstallId?.() ?? null) : null
})
void phoneInstallId.ensure()

setAppTokenSource({
  token: appAttestation.token,
  refresh: appAttestation.refresh,
  status: appAttestation.status,
  retrying: appAttestation.retrying,
  lastFailure: appAttestation.lastFailure,
  subscribe: appAttestation.subscribe,
  installId: phoneInstallId.current
})
