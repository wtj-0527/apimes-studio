import { expect, it, vi } from 'vitest'
import { startPreProfilePairing } from './pre-profile-pairing-coordinator'
import { settleMobileRelayPairingRecovery } from './pairing-dependencies'
import type { MobileRelayPairingJournal } from './mobile-relay-pairing-journal'
import type { MobileRelayCredentialBundle } from '../host-credentials/mobile-relay-credential-bundle'
import { pairingOffer } from '../test-support/rpc-recording/fixtures/relay-pairing-fixtures'
import type { connectMobileRelayForPairing } from './mobile-relay-physical-client'
import {
  PairingGetEndpointsParamsSchema,
  PairingProvisionRelayParamsSchema
} from '../../../src/shared/remote-runtime/relay/mobile-relay-credential-contract'
import { hashRelayCredential } from '../../../src/shared/remote-runtime/relay/relay-credential-hash'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('expo-crypto', () => ({
  getRandomBytes: (length: number) => new Uint8Array(length).fill(7),
  getRandomValues: <T extends Uint8Array>(array: T) => array.fill(7)
}))
vi.mock('expo-constants', () => ({ default: {} }))
vi.mock('../host-credentials/pairing-keychain', () => ({}))

it.each([
  ['ios', 'pairing.provisionRelay'],
  ['android', 'pairing.getEndpoints']
])(
  '%s recovers one committed device after losing %s on the 0.0.4 wire protocol',
  async (platform, lost) => {
    const offer = { ...pairingOffer(), endpoint: 'ws://localhost:6800' }
    let journal: MobileRelayPairingJournal | null = null
    let bundle: MobileRelayCredentialBundle | null = null
    let installs = 0
    let saved = 0
    let installedHash = ''
    const connectRelay: typeof connectMobileRelayForPairing = ({
      credential,
      expectedCredentialKind
    }) => ({
      close() {},
      async sendRequest(method, params) {
        if (!journal) {
          throw new Error('missing journal')
        }
        const reqId = journal.metadata.installReqId
        const result = {
          v: 1,
          reqId,
          authorizationMode: 'relay-basis',
          currentVersion: 1,
          resumeExpiresAt: 2_000_000_000_000
        }
        if (method === 'status.get') {
          return { ok: true, id: '1', result: {} }
        }
        if (method === 'pairing.provisionRelay') {
          const request = PairingProvisionRelayParamsSchema.parse(params)
          installs++
          installedHash = request.newResumeTokenHash
          if (request.reqId !== reqId || method === lost) {
            throw new Error('lost reply')
          }
          return { ok: true, id: '2', result }
        }
        if (
          method !== 'pairing.getEndpoints' ||
          expectedCredentialKind !== 'resume' ||
          !credential ||
          hashRelayCredential(credential) !== installedHash
        ) {
          throw new Error('lost reply')
        }
        const query = PairingGetEndpointsParamsSchema.parse(params)
        if (query.installReqId !== reqId || !query.resumeConfirmReqId) {
          throw new Error('wrong install')
        }
        const { v, directorUrl, cellUrl, assignmentEpoch, relayHostId, e2eeFraming } =
          journal.metadata.relay
        const relay = { v, directorUrl, cellUrl, assignmentEpoch, relayHostId, e2eeFraming }
        return {
          ok: true,
          id: '3',
          result: { v: 1, relay, installStatus: { v: 1, reqId, state: 'committed', result } }
        }
      }
    })
    const clearJournal = async () => {
      journal = null
    }
    const attempt = startPreProfilePairing({
      offer,
      timeoutMs: 25000,
      dependencies: {
        platform,
        connectRelay,
        resolveHostIdentity: async () => ({ id: 'fixture', name: 'fixture' }),
        saveJournal: async (value) => {
          journal = value
        },
        releaseJournal: () => {},
        updateJournal: async (_, update) => {
          if (journal) {
            journal.metadata = update(journal.metadata)
          }
        },
        recoverPendingJournal: async (input) =>
          settleMobileRelayPairingRecovery(input, 8000, {
            platform,
            connectRelay,
            clearJournal,
            loadJournal: async () => journal,
            claimJournal: async () => () => {},
            loadHosts: async () => [],
            readCredentialBundle: async () => bundle,
            writeCredentialBundle: async (value) => {
              bundle = value
            },
            savePairedHost: async () => {
              saved++
            }
          })
      }
    })
    await expect(attempt.result).resolves.toEqual({ hostId: 'fixture' })
    expect([installs, saved, journal]).toEqual([1, 1, null])
  }
)

it('accepts the original phone install and confirmation forms at the current desktop boundary', () => {
  const request = { reqId: 'install-legacy', newResumeTokenHash: 'a'.repeat(43) }
  expect(PairingProvisionRelayParamsSchema.parse(request)).toEqual(request)
  const status = { installReqId: request.reqId }
  const confirmation = { ...status, resumeConfirmReqId: 'confirm-legacy' }
  expect(PairingGetEndpointsParamsSchema.parse(status)).toEqual(status)
  expect(PairingGetEndpointsParamsSchema.parse(confirmation)).toEqual(confirmation)
  expect(
    PairingProvisionRelayParamsSchema.safeParse({ ...request, newResumeTokenHash: '' }).success
  ).toBe(false)
})
