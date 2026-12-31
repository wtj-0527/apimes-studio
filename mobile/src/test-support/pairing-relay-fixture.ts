import type { MobileRelayPairingJournal } from '../pairing/mobile-relay-pairing-journal'

const INVITE_LIFETIME_MS = 5 * 60 * 1000

export function pairingRelay() {
  return {
    v: 1 as const,
    directorUrl: 'https://director.example',
    cellUrl: 'https://cell.example',
    assignmentEpoch: 1,
    relayHostId: 'relay-host-0001x',
    e2eeFraming: 2 as const,
    inviteToken: 'invite000000000000000000000000000000000001x',
    inviteExpiresAt: Date.now() + INVITE_LIFETIME_MS
  }
}

const HOST = {
  endpoint: 'ws://192.168.1.10:8765',
  publicKeyB64: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8='
}
const DEVICE_TOKEN = 'device-token-1'

export function pairingOffer() {
  return { v: 2 as const, ...HOST, deviceToken: DEVICE_TOKEN, relay: pairingRelay() }
}

export function pairingJournal(hash: (token: string) => string): MobileRelayPairingJournal {
  const { inviteToken, ...relay } = pairingRelay()
  const journalId = 'pair-fixture-1'
  const pendingResumeToken = 'pending00000000000000000000000000000000001x'
  return {
    metadata: {
      v: 1,
      journalId,
      offerFingerprint: 'fingerprint0000000000000000000000000000001',
      host: { id: 'host-1', name: 'Fixture host', ...HOST, lastConnected: 0 },
      relay,
      installReqId: 'install-fixture-1',
      resumeConfirmReqId: 'confirm-fixture-1',
      pendingResumeTokenHash: hash(pendingResumeToken)
    },
    secrets: { v: 1, journalId, deviceToken: DEVICE_TOKEN, inviteToken, pendingResumeToken }
  }
}
