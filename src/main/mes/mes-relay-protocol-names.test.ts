import { createHmac, randomBytes } from 'node:crypto'
import nacl from 'tweetnacl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APIMES_STUDIO_HOST_PROOF_DOMAINS,
  buildHostChallengePlaintext,
  buildHostProofMacInput,
  buildHostProofTranscript,
  ORCA_HOST_PROOF_DOMAINS,
  type HostProofDomains
} from '../../../cloud/packages/relay-contract/src/host-proof-transcript'
import {
  legacyRelayHeaderName,
  readRelayHeader,
  RELAY_HOST_CAPABILITY_APIMES_STUDIO_PROOF,
  RELAY_HOST_DATA_ATTACHED_HEADER,
  RELAY_PHONE_E2EE_HELLO_HEADER,
  parseRelayHostCapabilities
} from '../../../cloud/packages/relay-contract/src/control-messages'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import type * as HostProofExports from '../runtime/mobile-cloud-relay/control-channel/relay-host-proof'
import type * as ControlProtocolExports from '../runtime/mobile-cloud-relay/control-channel/relay-control-protocol'
import type * as EndpointExports from '../../shared/remote-runtime/pairing/runtime-relay-endpoint'
import type * as PhoneProtocolExports from '../../shared/remote-runtime/relay/mobile-relay-phone-protocol'

import type { PairingRelay } from '../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'

type HostProofModule = typeof HostProofExports
type ControlProtocolModule = typeof ControlProtocolExports
type EndpointModule = typeof EndpointExports
type PhoneProtocolModule = typeof PhoneProtocolExports

const ORIGIN = 'https://relay.example'

// What the relay sends (host-session-registry.ts beginProof), bound to the given domain strings.
function relayChallenge(domains: HostProofDomains, hostPublicKey: Uint8Array, now: number) {
  const ephemeral = nacl.box.keyPair()
  const nonce = randomBytes(nacl.box.nonceLength)
  const secret = randomBytes(32)
  const challengeId = 'challenge-1'
  const expiresAt = now + 10_000
  const transcript = buildHostProofTranscript(
    {
      relayOrigin: ORIGIN,
      relayEphemeralPublicKey: ephemeral.publicKey,
      challengeNonce: nonce,
      challengeId,
      issuedAt: now,
      expiresAt,
      userId: 'user-1',
      profileId: 'profile-1',
      organizationId: '',
      relayHostId: 'host-1',
      hostPublicKey,
      assignmentEpoch: 1,
      resumeRequested: false
    },
    domains
  )
  const ciphertext = nacl.box(
    buildHostChallengePlaintext(transcript, secret, domains),
    nonce,
    hostPublicKey,
    ephemeral.secretKey
  )
  return {
    challenge: {
      challengeId,
      relayEphemeralPublicKeyB64: Buffer.from(ephemeral.publicKey).toString('base64'),
      nonceB64: Buffer.from(nonce).toString('base64'),
      ciphertextB64: Buffer.from(ciphertext).toString('base64'),
      expiresAt
    },
    expectedProof: createHmac('sha256', secret)
      .update(buildHostProofMacInput(transcript, domains))
      .digest('base64')
  }
}

describe('relay protocol names', () => {
  beforeEach(() => {
    setMesUpstreamTestMode(false)
    vi.resetModules()
  })
  afterEach(() => {
    setMesUpstreamTestMode(true)
    vi.resetModules()
  })

  it('answers host proofs bound to either name, and asks for its own', async () => {
    const proof: HostProofModule =
      await import('../runtime/mobile-cloud-relay/control-channel/relay-host-proof')
    const control: ControlProtocolModule =
      await import('../runtime/mobile-cloud-relay/control-channel/relay-control-protocol')
    const host = nacl.box.keyPair()
    const now = 1_800_000_000_000
    for (const domains of [APIMES_STUDIO_HOST_PROOF_DOMAINS, ORCA_HOST_PROOF_DOMAINS]) {
      const { challenge, expectedProof } = relayChallenge(domains, host.publicKey, now)
      const answer = proof.answerRelayHostChallenge(challenge, {
        relayOrigin: ORIGIN,
        userId: 'user-1',
        profileId: 'profile-1',
        organizationId: '',
        relayHostId: 'host-1',
        hostPublicKey: host.publicKey,
        hostSecretKey: host.secretKey,
        assignmentEpoch: 1,
        resumeRequested: false,
        now: () => now
      })
      expect(answer).toBe(expectedProof)
    }
    const [name, value] = Object.entries(control.RELAY_HOST_CAPABILITY_HEADERS)[0]
    expect(name).toBe('x-apimes-studio-host-capabilities')
    expect(parseRelayHostCapabilities(value).has(RELAY_HOST_CAPABILITY_APIMES_STUDIO_PROOF)).toBe(
      true
    )
  })

  it('sends relay headers under its own name; the relay reads both', async () => {
    const phone: PhoneProtocolModule =
      await import('../../shared/remote-runtime/relay/mobile-relay-phone-protocol')
    expect(phone.RELAY_PHONE_E2EE_HELLO_HEADER).toBe(RELAY_PHONE_E2EE_HELLO_HEADER)
    expect(phone.RELAY_HOST_DATA_ATTACHED_HEADER).toBe(RELAY_HOST_DATA_ATTACHED_HEADER)
    expect(RELAY_PHONE_E2EE_HELLO_HEADER).toBe('x-apimes-studio-e2ee-hello')
    expect(readRelayHeader({ 'x-orca-e2ee-hello': 'old' }, RELAY_PHONE_E2EE_HELLO_HEADER)).toBe(
      'old'
    )
    expect(
      readRelayHeader({ 'x-apimes-studio-e2ee-hello': 'new' }, RELAY_PHONE_E2EE_HELLO_HEADER)
    ).toBe('new')
    expect(legacyRelayHeaderName(RELAY_HOST_DATA_ATTACHED_HEADER)).toBe('x-orca-data-attached')
    expect(
      phone.relayResponseHeader({ 'x-orca-data-attached': '1' }, RELAY_HOST_DATA_ATTACHED_HEADER)
    ).toBe('1')
  })

  it('writes relay endpoints under its own prefix and reads saved Orca ones', async () => {
    const endpoint: EndpointModule =
      await import('../../shared/remote-runtime/pairing/runtime-relay-endpoint')
    const relay: PairingRelay = {
      v: 1,
      directorUrl: 'https://relay.example',
      cellUrl: 'https://relay.example',
      assignmentEpoch: 1,
      relayHostId: 'AAAAAAAAAAAAAAAA',
      inviteToken: 'A'.repeat(43),
      e2eeFraming: 2,
      inviteExpiresAt: 1_800_000_000_000
    }
    const written = endpoint.runtimeRelayEndpoint(relay)
    expect(written.startsWith('apimes-studio-relay:')).toBe(true)
    const saved = written.replace(/^apimes-studio-relay:/, 'orca-relay:')
    for (const value of [written, saved]) {
      expect(endpoint.isRuntimeRelayEndpoint(value)).toBe(true)
      expect(endpoint.parseRuntimeRelayEndpoint(value)?.relayHostId).toBe(relay.relayHostId)
    }
  })
})
