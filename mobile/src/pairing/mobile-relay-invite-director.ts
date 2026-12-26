import type { PairingRelay } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { relayConnectWebSocketUrl } from '../../../src/shared/remote-runtime/relay/client/relay-connect-url'
import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import {
  RelayMovedSchema,
  RelayPhoneHelloSchema
} from '../../../src/shared/remote-runtime/relay/mobile-relay-phone-protocol'

export class RelayDirectorUnavailable extends Error {}
export class RelayDirectorAcceptedInvite extends RelayDirectorUnavailable {}

export class RelayDirectorMoveNotNewerError extends Error {
  readonly cellUrl: string
  readonly assignmentEpoch: number
  readonly currentCellUrl: string
  readonly currentAssignmentEpoch: number

  constructor(args: {
    cellUrl: string
    assignmentEpoch: number
    currentCellUrl: string
    currentAssignmentEpoch: number
  }) {
    super('relay director move was not strictly newer')
    this.name = 'RelayDirectorMoveNotNewerError'
    this.cellUrl = args.cellUrl
    this.assignmentEpoch = args.assignmentEpoch
    this.currentCellUrl = args.currentCellUrl
    this.currentAssignmentEpoch = args.currentAssignmentEpoch
  }
}

export function resolvePairingInviteThroughDirector(args: {
  relay: PairingRelay
  signal?: AbortSignal
  timeoutMs?: number
  createSocket?: (url: string) => WebSocket
}): Promise<PairingRelay> {
  const socket = (args.createSocket ?? ((url) => new WebSocket(url)))(
    relayConnectWebSocketUrl(args.relay.directorUrl, args.relay.relayHostId)
  )
  return new Promise((resolve, reject) => {
    let settled = false
    let limit: RelayOuterError | undefined
    let closeGrace: ReturnType<typeof setTimeout> | undefined
    const timeout = setTimeout(
      () => finish(new RelayDirectorUnavailable('relay director resolution timed out')),
      args.timeoutMs ?? 5_000
    )
    const cancel = () => finish(new Error('pairing cancelled'))
    if (args.signal?.aborted) {
      cancel()
      return
    }
    args.signal?.addEventListener('abort', cancel, { once: true })
    socket.onopen = () => {
      if (settled) {
        return
      }
      socket.send(
        JSON.stringify({
          type: 'relay-auth',
          v: 1,
          mode: 'connect',
          credential: args.relay.inviteToken
        })
      )
    }
    socket.onmessage = (event) => {
      if (settled || limit) {
        return
      }
      if (typeof event.data !== 'string') {
        finish(new Error('invalid relay director move'))
        return
      }
      let value: unknown
      try {
        value = JSON.parse(event.data)
      } catch {
        finish(new Error('invalid relay director move'))
        return
      }
      const moved = RelayMovedSchema.safeParse(value)
      if (!moved.success) {
        const hello = RelayPhoneHelloSchema.safeParse(value)
        if (hello.success && !hello.data.ok) {
          const rejection = new RelayOuterError(hello.data.code, true)
          if (hello.data.code === 4429) {
            // Only the following close frame identifies a named limit.
            limit = rejection
            clearTimeout(timeout)
            closeGrace = setTimeout(() => finish(rejection), 250)
          } else {
            finish(rejection)
          }
        } else if (hello.success && hello.data.ok && hello.data.credentialKind === 'invite') {
          finish(new RelayDirectorAcceptedInvite('director accepted invite without a move'))
        } else {
          finish(new Error('invalid relay director move'))
        }
        return
      }
      if (moved.data.assignmentEpoch <= args.relay.assignmentEpoch) {
        finish(
          new RelayDirectorMoveNotNewerError({
            cellUrl: moved.data.cellUrl,
            assignmentEpoch: moved.data.assignmentEpoch,
            currentCellUrl: args.relay.cellUrl,
            currentAssignmentEpoch: args.relay.assignmentEpoch
          })
        )
        return
      }
      settled = true
      args.signal?.removeEventListener('abort', cancel)
      clearTimeout(timeout)
      socket.close()
      resolve({
        ...args.relay,
        cellUrl: moved.data.cellUrl,
        assignmentEpoch: moved.data.assignmentEpoch
      })
    }
    socket.onerror = () => {
      if (!limit) {
        finish(new RelayDirectorUnavailable('relay director transport error'))
      }
    }
    socket.onclose = (event) => {
      if (!settled) {
        finish(new RelayOuterError(limit?.code ?? (event.code || 1006), !!limit, event.reason))
      }
    }

    function finish(error: Error): void {
      if (settled) {
        return
      }
      settled = true
      args.signal?.removeEventListener('abort', cancel)
      clearTimeout(timeout)
      socket.close()
      clearTimeout(closeGrace)
      reject(error)
    }
  })
}
