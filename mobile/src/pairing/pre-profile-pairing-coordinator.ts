import type { ConnectOptions } from '../transport/rpc/direct-rpc-connect'
import type { PairingCandidateClient } from './mobile-relay-physical-client'
import { defaultDependencies, type Dependencies } from './pairing-dependencies'
import { traceTransfer } from '../diagnostics/transfer-failures'
import { INVITE_COOLDOWN_MS } from './pairing-relay-candidate'
import { PairingCodeRejectedError } from './pairing-candidate-race'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { runPairing, LostPairingReply } from './run-pairing'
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
  dependencies?: Partial<Dependencies>
}): PreProfilePairingAttempt {
  const dependencies = { ...defaultDependencies, ...args.dependencies }
  const clients = new Set<PairingCandidateClient>()
  const trace = traceTransfer('pair')
  let relayUnavailable = false
  trace.stage('prepare')
  let disposed = false
  let timedOut = false
  const deadline = createPairingStageDeadline(args.timeoutMs, () => {
    timedOut = true
    dispose()
  })

  const dispose = (): void => {
    if (disposed) {
      return
    }
    disposed = true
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
      if (disposed) {
        throw new Error('pairing cancelled')
      }
    }
    return runPairing(
      args.offer,
      args.connectOptions,
      dependencies,
      clients,
      () => disposed,
      deadline.arm,
      (stage, route) => {
        if (disposed) {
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
      }
    )
  }
  const result = start()
    .catch(async (error: unknown) => {
      if (savedJournalId && !disposed && error instanceof LostPairingReply) {
        dependencies.releaseJournal(savedJournalId)
        for (const client of clients) {
          client.close()
        }
        trace.stage('resume', 'relay')
        args.onRetry?.(true)
        const hostId = await dependencies.recoverPendingJournal(args.offer).catch(() => undefined)
        if (hostId && !disposed) {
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
      if (!disposed || timedOut) {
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
      if (timedOut) {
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
