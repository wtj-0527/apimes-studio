import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { PairingCodeRejectedError } from './pairing-candidate-race'
import { Platform } from 'react-native'
import { connect } from '../transport/rpc/direct-rpc-connect'
import { resolvePairingHostIdentity, savePairedHost } from '../host-catalog/host-store'
import {
  loadMobileRelayPairingJournal,
  clearMobileRelayPairingJournal,
  releaseMobileRelayPairingJournal,
  saveMobileRelayPairingJournal,
  updateMobileRelayPairingJournal
} from './mobile-relay-pairing-journal-store'
import { recoverMobileRelayPairing } from './mobile-relay-pairing-recovery'
import { pairingOfferFingerprint } from './mobile-relay-pairing-journal'
import {
  readMobileRelayCredentialBundle,
  writeMobileRelayCredentialBundle
} from '../host-credentials/mobile-relay-credential-bundle'
import { connectMobileRelayForPairing } from './mobile-relay-physical-client'
import { resolvePairingInviteThroughDirector } from './mobile-relay-invite-director'
import { recordHostDescriptorFromStatus } from '../host-descriptors/host-descriptor-recorder'
import { exchangePairingTicket } from './pairing-ticket-exchange'
import { registerFreshMobileDeviceKey } from './mobile-device-key-registration'
import { activateHostDeviceKey } from '../host-credentials/host-device-key-store'
export type Dependencies = {
  connectDirect: typeof connect
  connectRelay: typeof connectMobileRelayForPairing
  resolveInviteDirector: typeof resolvePairingInviteThroughDirector
  resolveHostIdentity: typeof resolvePairingHostIdentity
  savePairedHost: typeof savePairedHost
  saveJournal: typeof saveMobileRelayPairingJournal
  updateJournal: typeof updateMobileRelayPairingJournal
  clearJournal: typeof clearMobileRelayPairingJournal
  releaseJournal: typeof releaseMobileRelayPairingJournal
  recoverPendingJournal: (offer: PairingOffer) => Promise<string | void>
  writeCredentialBundle: typeof writeMobileRelayCredentialBundle
  recordDescriptorFromStatus: typeof recordHostDescriptorFromStatus
  exchangeTicket: typeof exchangePairingTicket
  registerDeviceKey: typeof registerFreshMobileDeviceKey
  activateDeviceKey: typeof activateHostDeviceKey
  now: () => number
  platform: string
}

export const defaultDependencies: Dependencies = {
  connectDirect: connect,
  connectRelay: connectMobileRelayForPairing,
  resolveInviteDirector: resolvePairingInviteThroughDirector,
  resolveHostIdentity: resolvePairingHostIdentity,
  savePairedHost,
  saveJournal: saveMobileRelayPairingJournal,
  updateJournal: updateMobileRelayPairingJournal,
  clearJournal: clearMobileRelayPairingJournal,
  releaseJournal: releaseMobileRelayPairingJournal,
  recoverPendingJournal: (offer) =>
    settleMobileRelayPairingRecovery(offer, PENDING_RECOVERY_WAIT_MS),
  writeCredentialBundle: writeMobileRelayCredentialBundle,
  recordDescriptorFromStatus: recordHostDescriptorFromStatus,
  exchangeTicket: exchangePairingTicket,
  registerDeviceKey: registerFreshMobileDeviceKey,
  activateDeviceKey: activateHostDeviceKey,
  now: Date.now,
  platform: Platform.OS
}

// How long a new scan lets a previous attempt's recovery publish a committed
// install before the new journal supersedes it.
const PENDING_RECOVERY_WAIT_MS = 8_000

// The recovery can publish and clear its journal after the screen stops waiting.
const lateInstalls = new WeakMap<PairingOffer, { id: string; hash: string }>()

// A repeated scan must reconcile the original install before spending another invite.
export async function settleMobileRelayPairingRecovery(
  offer: PairingOffer,
  timeoutMs: number,
  overrides: Parameters<typeof recoverMobileRelayPairing>[0] = {}
): Promise<string | undefined> {
  const dependencies = {
    loadJournal: loadMobileRelayPairingJournal,
    readCredentialBundle: readMobileRelayCredentialBundle,
    ...overrides
  }
  const pending = await dependencies.loadJournal()
  if (!pending?.metadata.winner) {
    const late = lateInstalls.get(offer)
    if (late && (await dependencies.readCredentialBundle(late.id))?.current.hash === late.hash) {
      lateInstalls.delete(offer)
      return late.id
    }
    return
  }
  const same = pending.metadata.offerFingerprint === pairingOfferFingerprint(offer)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const recovery = recoverMobileRelayPairing(overrides).then((result) => {
      if (same && result === 'recovered') {
        lateInstalls.set(offer, {
          id: pending.metadata.host.id,
          hash: pending.metadata.pendingResumeTokenHash
        })
      }
      return result
    })
    const result = await Promise.race([
      recovery,
      new Promise<'deferred'>((resolve) => {
        timer = setTimeout(() => resolve('deferred'), timeoutMs)
      })
    ])
    if (!same) {
      return
    }
    const id = pending.metadata.host.id
    const bundle = await dependencies.readCredentialBundle(id)
    if (
      result === 'recovered' &&
      bundle?.current.hash === pending.metadata.pendingResumeTokenHash
    ) {
      lateInstalls.delete(offer)
      return id
    }
    if (result === 'abandoned') {
      throw new PairingCodeRejectedError()
    }
    throw new Error('pairing install not confirmed')
  } finally {
    clearTimeout(timer)
  }
}
