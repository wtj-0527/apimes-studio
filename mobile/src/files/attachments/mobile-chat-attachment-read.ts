import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { sharedPromiseSettlementWaiters } from '../../../../src/shared/concurrency/promise-settlement-waiters'
import { AttachmentContentError } from './mobile-chat-attachment-errors'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import { recomputeOn } from '../../hooks/recompute-on'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { hostStatusProbe } from '../../transport/connection/host-status-probe-operations'
import { readHostStatusReply } from '../../query/host-status-query'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import { attachmentDownloadChunkSchema } from '../../../../src/shared/attachment-text/attachment-download-chunk'
import {
  connectionEpoch,
  readsAcrossReconnects
} from '../../transport/connection/read-across-reconnects'

// Match the shared wire identifier without importing the host capability aggregate into this route.
const AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY = 'native-chat.text-attachment-read.v1'

const textRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-attachment.text-chunk',
    method: 'agentSessionAttachment.readTextChunk',
    acceptance: 'object-result-or-null',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('attachment-text-chunk', attachmentDownloadChunkSchema)
  })
)

type AttachmentReaderClient = UnvalidatedRpcRequestPort &
  Pick<RpcClient, 'getState' | 'getLastConnectedAt' | 'getGeneration' | 'onStateChange'>

type LiveAttachmentReaderClient = AttachmentReaderClient & Pick<RpcClient, 'onConnectionPathChange'>

/** The host predates text attachment reads from a phone; the preview shows the shared update notice. */
export const TEXT_ATTACHMENT_HOST_UPDATE_ERROR =
  'This host cannot open text attachments yet. Update APIMes on that host, then retry.'

export function useMobileChatAttachmentReader(
  client: LiveAttachmentReaderClient | null,
  clientState: ConnectionState
): AttachmentTextRead & { connected: boolean } {
  // Read mutable client getters via external-store snapshot so React Compiler never freezes them on client identity.
  const epoch = useSyncExternalStore(
    (onStoreChange) => {
      if (!client) {
        return () => {}
      }
      const unsubState = client.onStateChange(onStoreChange)
      const unsubPath = client.onConnectionPathChange?.(onStoreChange)
      return () => {
        unsubState()
        unsubPath?.()
      }
    },
    () => (client ? connectionEpoch(client) : '')
  )
  return useMemo(
    () =>
      recomputeOn([epoch, clientState], () =>
        Object.assign(createMobileChatAttachmentReader(client), {
          connected: clientState === 'connected' && client?.getState() === 'connected'
        })
      ),
    [client, clientState, epoch]
  )
}

/** Keeps one reader identity for paged text sources while routing each read through the latest epoch. */
export function useStableMobileChatAttachmentReader(read: AttachmentTextRead): AttachmentTextRead {
  const readRef = useRef(read)
  useLayoutEffect(() => {
    readRef.current = read
  })
  return useMemo(
    () =>
      Object.assign(
        (request: Parameters<AttachmentTextRead>[0], signal?: AbortSignal) =>
          readRef.current(request, signal),
        { assertCurrent: () => readRef.current.assertCurrent?.() }
      ),
    []
  )
}

function relayInterrupted(reply: RpcResponse): boolean {
  return (
    !reply.ok &&
    (reply.error.code === 'remote_runtime_unavailable' || reply.error.code === 'runtime_timeout')
  )
}

const READ_REFUSED =
  'Unable to read this attachment. Reconnect and try again. The file may have been removed or changed.'

async function attachmentRuntime(
  client: AttachmentReaderClient,
  assertCurrent: () => void,
  signal?: AbortSignal
): Promise<string | undefined> {
  const reply = await readHostStatusReply(client, {
    signal,
    timeoutMs: 15_000,
    failWhenDisconnected: true,
    beforeSend: assertCurrent
  })
  signal?.throwIfAborted()
  assertCurrent()
  if (relayInterrupted(reply)) {
    throw new Error('Connection changed. Retry to reopen the attachment.')
  }
  if (!reply.ok) {
    throw new Error(READ_REFUSED)
  }
  const host = hostStatusProbe.interpret(reply)
  if (
    !host.accepted ||
    !host.value?.capabilities?.includes(AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY)
  ) {
    throw new Error(TEXT_ATTACHMENT_HOST_UPDATE_ERROR)
  }
  return reply._meta?.runtimeId
}

/** Reads one range. A range asked for again on a new connection is still refused if the file changed: it names the snapshot. */
export function createMobileChatAttachmentReader(
  client: AttachmentReaderClient | null
): AttachmentTextRead {
  let status: { epoch: string; reply: ReturnType<typeof attachmentRuntime> } | undefined
  const assertCurrent = (epoch?: string) => {
    if (
      !client ||
      client.getState() !== 'connected' ||
      (epoch !== undefined && connectionEpoch(client) !== epoch)
    ) {
      throw new Error('Connection changed. Retry to reopen the attachment.')
    }
  }
  const readOnce = async (
    client: AttachmentReaderClient,
    request: Parameters<typeof textRead.request>[1],
    signal?: AbortSignal
  ) => {
    const epoch = connectionEpoch(client)
    const beforeSend = () => assertCurrent(epoch)
    signal?.throwIfAborted()
    beforeSend()
    if (!request.expectedSnapshot || status?.epoch !== epoch) {
      status = { epoch, reply: attachmentRuntime(client, beforeSend, signal) }
    }
    const pending = status
    const forget = () => {
      if (status === pending) {
        status = undefined
      }
    }
    const runtimeId = await sharedPromiseSettlementWaiters(pending.reply)
      .wait({ signal, timeoutMs: 15_000 })
      .catch((error: unknown) => {
        // A resumed range must not inherit a canceled status probe.
        forget()
        throw error
      })
    signal?.throwIfAborted()
    beforeSend()
    const reply = await sharedPromiseSettlementWaiters(
      textRead.request(client, request, {
        timeoutMs: 15_000,
        failWhenDisconnected: true,
        beforeSend,
        signal
      })
    ).wait({ signal, timeoutMs: 15_000 })
    signal?.throwIfAborted()
    beforeSend()
    if (relayInterrupted(reply)) {
      forget()
      throw new Error('Connection changed. Retry to reopen the attachment.')
    }
    if (runtimeId && reply._meta?.runtimeId !== runtimeId) {
      throw new AttachmentContentError('The attachment host changed. Close it and reopen it.')
    }
    const chunk = textRead.interpret(reply)
    if (!chunk) {
      throw new AttachmentContentError(READ_REFUSED)
    }
    return { ...chunk, runtimeId: reply._meta?.runtimeId ?? undefined }
  }
  const repeat = client && readsAcrossReconnects(client)
  return Object.assign(
    async (request: Parameters<typeof textRead.request>[1], signal?: AbortSignal) => {
      if (!client || !repeat) {
        throw new Error('Connection changed. Retry to reopen the attachment.')
      }
      return repeat(signal, () => readOnce(client, request, signal))
    },
    { assertCurrent: () => assertCurrent() }
  )
}
