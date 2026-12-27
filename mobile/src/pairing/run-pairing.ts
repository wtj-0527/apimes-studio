import { PairingCodeRejectedError } from './pairing-candidate-race'
import type { ConnectOptions } from '../transport/rpc/direct-rpc-connect'
import type { PairingCandidateClient } from './mobile-relay-physical-client'
import type { Dependencies } from './pairing-dependencies'
import type { traceTransfer } from '../diagnostics/transfer-failures'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import {
  isPairingRelayRpcUnavailable,
  relayPathPairingRefusal
} from './pairing-relay-rpc-unavailable'
import {
  relayCredentialProvision,
  relayPairingEndpointsRead
} from './mobile-relay-pairing-operations'
import {
  createMobileRelayPairingJournal,
  type MobileRelayPairingJournal
} from './mobile-relay-pairing-journal'
import { attributePairingLogPath } from '../diagnostics/connection/pairing-log-path'
import { createRecoveringPairingRelayCandidate } from './pairing-relay-candidate'
import { createPairingRelayLogger } from '../diagnostics/connection/pairing-relay-log'
import { redactSocketEndpoint } from '../diagnostics/connection/socket-event-debug'
import { assertCommittedInstall } from './pairing-relay-host'
import {
  assertPairingActive,
  commitDirectPairingResult,
  commitRelayPairingResult
} from './pre-profile-pairing-commit'
import { assertMobilePairingOffer } from './mobile-pairing-offer-scope'
import { planDirectPairingCandidate, racePairingWithLastResort } from './pairing-direct-candidate'

export async function runPairing(
  offer: PairingOffer,
  connectOptions: ConnectOptions | undefined,
  dependencies: Dependencies,
  clients: Set<PairingCandidateClient>,
  signal: AbortSignal,
  onProgress: () => void,
  stage: ReturnType<typeof traceTransfer>['stage'],
  onJournalSaved: (journalId: string) => void,
  openedBy?: string
): Promise<{ hostId: string }> {
  const isDisposed = () => signal.aborted
  assertMobilePairingOffer(offer)
  const now = dependencies.now()
  // Use the preserved host id for every artifact so re-pairing updates one card (STA-1840).
  const nativeRelay = offer.relay && dependencies.platform !== 'web'
  const [identity, recovered] = await Promise.all([
    dependencies.resolveHostIdentity(offer.publicKeyB64, `host-${now}`, openedBy),
    nativeRelay ? dependencies.recoverPendingJournal(offer) : undefined
  ])
  assertPairingActive(isDisposed)
  if (recovered) {
    return { hostId: recovered }
  }
  const { id: hostId, name: hostName } = identity
  let journal: MobileRelayPairingJournal | null = null
  if (offer.relay && nativeRelay) {
    journal = createMobileRelayPairingJournal({
      offer: { ...offer, relay: offer.relay },
      hostId,
      hostName,
      openedBy,
      now
    })
    await dependencies.saveJournal(journal)
    onJournalSaved(journal.metadata.journalId)
    assertPairingActive(isDisposed)
  }

  onProgress()
  const direct = planDirectPairingCandidate({
    offer,
    relayOffer: journal !== null,
    connect: dependencies.connectDirect,
    options: { ...connectOptions, onLog: attributePairingLogPath('direct', connectOptions?.onLog) },
    track: (client) => clients.add(client)
  })
  const candidates = direct.candidates
  if (candidates.length) {
    stage('dial', 'direct')
  }
  const log = createPairingRelayLogger(connectOptions?.onLog)
  const inviteExpired = journal && journal.metadata.relay.inviteExpiresAt <= dependencies.now()
  if (inviteExpired && !candidates.length) {
    throw new PairingCodeRejectedError()
  }
  if (journal && !inviteExpired) {
    log(
      'info',
      'Relay: pairing candidate started',
      redactSocketEndpoint(journal.metadata.relay.cellUrl)
    )
    const relayClient = createRecoveringPairingRelayCandidate({
      journal,
      onStage: (name) => stage(name, 'relay'),
      connect: (relay, onLog, onProgress) =>
        dependencies.connectRelay({
          relay,
          deviceToken: offer.deviceToken,
          desktopPublicKeyB64: offer.publicKeyB64,
          onLog,
          onProgress
        }),
      resolveDirector: (relay, signal) => dependencies.resolveInviteDirector({ relay, signal }),
      persistMove: async (relay) => {
        journal = {
          ...journal!,
          metadata: {
            ...journal!.metadata,
            relay: {
              ...journal!.metadata.relay,
              cellUrl: relay.cellUrl,
              assignmentEpoch: relay.assignmentEpoch
            }
          }
        }
        await dependencies.updateJournal(journal.metadata.journalId, () => journal!.metadata)
      },
      now: dependencies.now,
      onLog: attributePairingLogPath('relay', connectOptions?.onLog)
    })
    clients.add(relayClient)
    candidates.push({ path: 'relay', client: relayClient })
  }
  const winner = await racePairingWithLastResort(candidates, direct.lastResort, signal)
  log('success', 'Pairing path selected', `winner: ${winner.path}`)
  onProgress()
  assertPairingActive(isDisposed)

  if (!journal) {
    stage('save', 'direct')
    return commitDirectPairingResult({
      offer,
      hostId,
      hostName,
      openedBy,
      now,
      client: winner.client,
      status: winner.status,
      log,
      isDisposed,
      dependencies
    })
  }

  journal = {
    ...journal,
    metadata: {
      ...journal.metadata,
      winner: winner.path,
      authorizationMode: winner.path === 'direct' ? 'authenticated-direct' : 'relay-basis'
    }
  }
  await dependencies.updateJournal(journal.metadata.journalId, () => journal!.metadata)
  assertPairingActive(isDisposed)
  stage('install', winner.path)
  const provision = await installReply(
    winner.client,
    relayCredentialProvision.request(winner.client, {
      reqId: journal.metadata.installReqId,
      newResumeTokenHash: journal.metadata.pendingResumeTokenHash
    })
  )
  onProgress()
  if (isPairingRelayRpcUnavailable(provision)) {
    if (winner.path !== 'direct') {
      throw relayPathPairingRefusal(provision.error.code)
    }
    // Log the refusal code because LAN-only success otherwise hides why relay was unavailable.
    log('info', 'Relay: desktop will not serve relay pairing', provision.error.code)
    return commitDirectPairingResult({
      offer,
      hostId,
      hostName,
      openedBy,
      now,
      client: winner.client,
      status: winner.status,
      journalId: journal.metadata.journalId,
      log,
      isDisposed,
      dependencies
    })
  }
  const installed = relayCredentialProvision.interpret(provision)
  stage('endpoints', winner.path)
  const endpointsReply = await installReply(
    winner.client,
    relayPairingEndpointsRead.request(winner.client, {
      installReqId: journal.metadata.installReqId
    })
  )
  onProgress()
  const endpoints = relayPairingEndpointsRead.interpret(endpointsReply)
  assertCommittedInstall(endpoints.installStatus, installed)
  if (!endpoints.relay) {
    throw new Error('desktop returned no relay endpoint after credential install')
  }
  assertPairingActive(isDisposed)
  stage('save', winner.path)
  return commitRelayPairingResult({
    offer,
    hostId,
    journal,
    installed,
    relay: endpoints.relay,
    client: winner.client,
    status: winner.status,
    log,
    isDisposed,
    dependencies
  })
}

export class LostPairingReply extends Error {}
async function installReply<T>(client: PairingCandidateClient, reply: Promise<T>): Promise<T> {
  const timer = setTimeout(() => client.close(), 12_000)
  try {
    return await reply
  } catch {
    throw new LostPairingReply('Pairing reply lost')
  } finally {
    clearTimeout(timer)
  }
}
