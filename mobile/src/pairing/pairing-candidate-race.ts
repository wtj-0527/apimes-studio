import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { isExplicitCredentialRejection } from '../transport/relay/relay-credential-eligibility'
import {
  hostAnsweredStatusProbe,
  hostStatusProbe,
  readPairingCandidateStatus
} from '../transport/connection/host-status-probe-operations'
import type { PairingCandidateClient } from './mobile-relay-physical-client'
import type { HostStatusReply } from '../transport/hosts/host-status-reply-schema'
import { PairedE2EEAuthenticationError } from '../../../src/shared/remote-runtime/relay/client/paired-e2ee-v2-physical-channel'
import { AUTH_REJECTED } from '../transport/rpc/rpc-client-authentication-retry'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'

/** The desktop refused the scanned code: it expired or a newer code replaced it. */
export class PairingCodeRejectedError extends Error {
  constructor() {
    super('desktop rejected the pairing code')
  }
}

// Relay and direct report a refused credential differently; old desktops use the same signals.
function isRefusedError(error: unknown): boolean {
  return (
    isExplicitCredentialRejection(error) ||
    error instanceof PairedE2EEAuthenticationError ||
    (error instanceof Error && error.message === AUTH_REJECTED)
  )
}

function isRefusedReply(reply: RpcResponse): boolean {
  return !reply.ok && reply.error.code === 'unauthorized'
}

export type PairingCandidatePath = 'direct' | 'relay'

export type PairingCandidate = {
  path: PairingCandidatePath
  client: PairingCandidateClient
}

export type PairingCandidateWinner = PairingCandidate & {
  status: HostStatusReply | null
}

// Give the other route one handshake and status round trip after a definite refusal.
const REFUSAL_GRACE_MS = 3_000

export function racePairingCandidates(
  candidates: readonly PairingCandidate[],
  signal?: AbortSignal
): Promise<PairingCandidateWinner> {
  return new Promise((resolve, reject) => {
    const successes: PairingCandidateWinner[] = []
    let failures = 0
    let failure: Error | undefined
    let grace: ReturnType<typeof setTimeout> | undefined
    let settled = false
    let selectionQueued = false
    if (signal?.aborted) {
      finishFailure()
      return
    }
    signal?.addEventListener('abort', finishFailure, { once: true })
    for (const candidate of candidates) {
      void hostStatusProbe.request(candidate.client).then(
        (reply) => {
          if (!hostAnsweredStatusProbe(reply)) {
            failed(isRefusedReply(reply))
            return
          }
          successes.push({ ...candidate, status: readPairingCandidateStatus(reply) })
          if (selectionQueued) {
            return
          }
          selectionQueued = true
          // Why: defer one microtask so simultaneous successes are visible and
          // direct deterministically wins the exact tie regardless of callback order.
          queueMicrotask(() => {
            if (settled) {
              return
            }
            settle()
            const winner = successes.find(({ path }) => path === 'direct') ?? successes[0]!
            for (const loser of candidates) {
              if (loser.client !== winner.client) {
                loser.client.close()
              }
            }
            resolve(winner)
          })
        },
        (error: unknown) => {
          failed(isRefusedError(error), error)
        }
      )
    }

    function settle(): void {
      settled = true
      clearTimeout(grace)
      signal?.removeEventListener('abort', finishFailure)
    }

    function finishFailure(): void {
      if (!settled) {
        settle()
        reject(failure ?? new Error('direct and relay pairing paths both failed'))
      }
    }

    function failed(refused: boolean, error?: unknown): void {
      if (settled || successes.length > 0) {
        return
      }
      failures++
      if (refused) {
        failure = new PairingCodeRejectedError()
      } else if (error instanceof RelayOuterError && (error.code === 4404 || error.code === 4429)) {
        failure ??= error
      }
      if (failures === candidates.length) {
        finishFailure()
      } else if (refused && grace === undefined) {
        grace = setTimeout(finishFailure, REFUSAL_GRACE_MS)
      }
    }
  })
}
