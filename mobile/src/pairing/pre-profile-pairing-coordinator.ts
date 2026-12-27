import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import type { ConnectOptions } from '../transport/rpc/direct-rpc-connect'
import type { PairingCandidateClient } from './mobile-relay-physical-client'
import { defaultDependencies, type Dependencies } from './pairing-dependencies'
import { traceTransfer } from '../diagnostics/transfer-failures'
import { INVITE_COOLDOWN_MS } from './pairing-relay-candidate'
import { PairingCodeRejectedError } from './pairing-candidate-race'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { runPairing, LostPairingReply } from './run-pairing'
import { trackScan } from './running-scans'
import { createPairingStageDeadline } from './pairing-stage-deadline'

export type PreProfilePairingAttempt = {
  readonly result: Promise<{ hostId: string }>
  readonly timedOut: boolean
  readonly relayUnavailable: boolean
  dispose(): void
}

const retryAfter = new WeakMap<PairingOffer, number>()

export function startPreProfilePairing(args: {
  offer: PairingOffer
  timeoutMs: number
  connectOptions?: ConnectOptions
  onRetry?: (retrying: boolean) => void
  /** The phone's sign-in that opens this computer; left out when it is paired by code. */
  openedBy?: string
  dependencies?: Partial<Dependencies>
}): PreProfilePairingAttempt {
  const dependencies = { ...defaultDependencies, ...args.dependencies }
  const clients = new Set<PairingCandidateClient>()
  const trace = traceTransfer('pair')
  let relayUnavailable = false
  trace.stage('prepare')
  const controller = new AbortController()
  const { signal } = controller
  let timedOut = false
  const deadline = createPairingStageDeadline(args.timeoutMs, () => {
    timedOut = true
    dispose()
  })

  const dispose = (): void => {
    if (signal.aborted) {
      return
    }
    controller.abort()
    deadline.stop()
    for (const client of clients) {
      client.close()
    }
    clients.clear()
  }

  deadline.arm()

  let savedJournalId: string | null = null
  const start = async () => {
    const delay = (retryAfter.get(args.offer) ?? 0) - dependencies.now()
    if (delay > 0) {
      args.onRetry?.(true)
      await new Promise((resolve) => setTimeout(resolve, delay))
      if (signal.aborted) {
        throw new Error('pairing cancelled')
      }
    }
    return runPairing(
      args.offer,
      args.connectOptions,
      dependencies,
      clients,
      signal,
      deadline.arm,
      (stage, route) => {
        if (signal.aborted) {
          return
        }
        trace.stage(stage, route)
        if (stage === 'dial') {
          relayUnavailable = route === 'relay'
        }
        if (stage === 'hello' || stage === 'install' || stage === 'offline') {
          relayUnavailable = false
        }
        if (stage === 'director' || stage === 'resume') {
          args.onRetry?.(true)
        }
        if (stage === 'authenticated' || stage === 'install') {
          args.onRetry?.(false)
        }
      },
      (journalId) => {
        savedJournalId = journalId
      },
      args.openedBy
    )
  }
  const result = start()
    .catch(async (error: unknown) => {
      if (savedJournalId && !signal.aborted && error instanceof LostPairingReply) {
        dependencies.releaseJournal(savedJournalId)
        for (const client of clients) {
          client.close()
        }
        trace.stage('resume', 'relay')
        args.onRetry?.(true)
        const hostId = await dependencies.recoverPendingJournal(args.offer).catch(() => undefined)
        if (hostId && !signal.aborted) {
          return { hostId }
        }
      }
      if (args.offer.relay && savedJournalId) {
        const now = dependencies.now()
        retryAfter.set(args.offer, now + INVITE_COOLDOWN_MS)
        if (args.offer.relay.inviteExpiresAt <= now) {
          throw new PairingCodeRejectedError()
        }
      }
      if (!signal.aborted || timedOut) {
        trace.fail(
          timedOut
            ? 'timeout'
            : error instanceof PairingCodeRejectedError
              ? 'refused'
              : relayUnavailable
                ? 'offline'
                : 'failed'
        )
      }
      if (
        timedOut &&
        !(error instanceof PairingCodeRejectedError || error instanceof RelayOuterError)
      ) {
        throw new Error('mobile pairing timed out')
      }
      throw error
    })
    .finally(() => {
      if (savedJournalId) {
        dependencies.releaseJournal(savedJournalId)
      }
      deadline.stop()
      for (const client of clients) {
        client.close()
      }
      clients.clear()
    })

  if (!args.openedBy) {
    trackScan(result)
  }

  return {
    result,
    get relayUnavailable() {
      return relayUnavailable
    },
    get timedOut() {
      return timedOut
    },
    dispose
  }
}
