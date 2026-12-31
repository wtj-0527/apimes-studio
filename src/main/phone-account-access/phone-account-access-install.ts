import * as z from 'zod'
import type { ConnectorRuntimeKind } from '../connector-cloud/connector-machine'
import { displayText } from '../connector-cloud/connector-places'
import { requestWithSignIn, type SignInCall } from '../connector-cloud/connector-invite-wake'
import { mainSessionFetch } from '../network/main-session-fetch'
import type { getOrcaCloudAuthConfig } from '../orca-profiles/cloud-auth/profile-cloud-auth-config'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { desktopLinks } from '../apimes/desktop-remote/desktop-links'
import { installMark } from './install-mark'
import { AccountPhonesStore } from './account-phones-store'
import { SignedInPhones } from './signed-in-phones'
import { PhoneAccountAccess } from './phone-account-access'
import { PhonePassVerifier } from './phone-pass-verifier'
import { TeammatePhones } from './teammate-phones'
import { tellComputerKey } from './this-computer-key'

/** Tells the sign-in service that a phone opened this computer, which emails the person once; true
 *  once that needs no more. */
export async function reportPhoneOpened(
  call: SignInCall,
  origin: string,
  phone: { sessionId: string; computerName: string },
  fetchImpl: typeof globalThis.fetch = mainSessionFetch
): Promise<boolean> {
  const { result } = await requestWithSignIn({
    method: 'POST',
    call,
    url: `${origin}/v1/desktop/auth/phone-opened`,
    body: { ...phone, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    schema: z.object({ done: z.boolean() }),
    fetchImpl
  })
  return result.ok && result.value.done
}

/** This host's access for phones signed in to its account; null without APIMes Studio Cloud. */
export function createPhoneAccountAccess(
  runtime: OrcaRuntimeService,
  kind: ConnectorRuntimeKind,
  authConfig: ReturnType<typeof getOrcaCloudAuthConfig>,
  userDataPath: string,
  linkedAccount: () => string | null
): PhoneAccountAccess | null {
  const cloud = runtime.parts.bots.getConnectorCloud()
  if (!cloud || !authConfig.configured) {
    return null
  }
  const origin = authConfig.config.apiBaseUrl
  const asThisSignIn: SignInCall = async (operation) =>
    (await runtime.parts.bots.botCloudAuth?.((token) => operation(token))) ?? {
      status: 'reconnect-required'
    }
  const phonesStore = new AccountPhonesStore(userDataPath)
  const passes = new PhonePassVerifier({ origin, fetchImpl: mainSessionFetch })
  const marks = new Map<string, Promise<string | null>>()
  const thisInstall = async () => {
    const account = linkedAccount()
    if (!account) {
      return null
    }
    const mark = marks.get(account) ?? installMark(userDataPath, account)
    marks.set(account, mark)
    return await mark
  }
  const access = new PhoneAccountAccess({
    cloud,
    kind,
    computer: () => {
      const publicKey = runtime.parts.host.botShareDevices?.getE2EEPublicKey()
      const name = displayText(runtime.parts.host.readMachineName())
      return publicKey && name ? { name, platform: process.platform, publicKey } : null
    },
    details: async () => {
      const installed = await thisInstall()
      const deviceKey = desktopLinks.deviceKey?.()
      return {
        ...(installed ? { installMark: installed } : {}),
        ...(deviceKey ? { deviceKey, opensToComputers: true } : {})
      }
    },
    answerComputer: async (ask) => (await desktopLinks.answerComputer?.(ask)) ?? null,
    onComputerReady: (listener) => runtime.parts.bots.onBotShareHostKeyReady(listener),
    keyTold: () => tellComputerKey(runtime.parts.bots.botCloudAuth),
    passes,
    teammates: new TeammatePhones({
      passes,
      endPhones: (ended) => runtime.parts.host.botShareDevices?.endTeammatePhones(ended)
    }),
    linkedAccount,
    phones: new SignedInPhones({
      store: phonesStore,
      signedInAccount: cloud.signedInAccount,
      reportOpened: (sessionId) =>
        reportPhoneOpened(asThisSignIn, origin, {
          sessionId,
          computerName: displayText(runtime.parts.host.readMachineName())
        }),
      endPhones: (removed) => runtime.parts.host.botShareDevices?.endAccountPhones(removed),
      forgetPhones: (kept) => runtime.parts.host.botShareDevices?.forgetAccountPhones(kept)
    }),
    approved: phonesStore,
    // Checked again here, so no path makes a code for a phone nobody allowed.
    mintCode: async (deviceName, pass) =>
      phonesStore.isApproved(pass)
        ? await runtime.parts.host.botShareDevices?.createAccountPhoneOffer(deviceName, pass)
        : undefined,
    endPhones: () => runtime.parts.host.botShareDevices?.endAccountPhones(),
    discardCode: (deviceId) =>
      runtime.parts.host.botShareDevices?.discardPendingMobilePairingDevice(deviceId)
  })
  if (kind === 'desktop') {
    desktopLinks.callComputers = (...request) => cloud.invites.callComputers(...request)
    desktopLinks.installMark = thisInstall
    desktopLinks.readyChanged = access.detailsChanged
  }
  return access
}
