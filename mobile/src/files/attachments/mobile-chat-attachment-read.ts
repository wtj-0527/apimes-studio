import { attachmentDownloadChunkSchema } from '../../../../src/shared/attachment-text/attachment-download-chunk'
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { sharedPromiseSettlementWaiters } from '../../../../src/shared/concurrency/promise-settlement-waiters'
import { recomputeOn } from '../../hooks/recompute-on'
import {
  connectionEpoch,
  readsAcrossReconnects
} from '../../transport/connection/read-across-reconnects'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { hostStatusProbe } from '../../transport/connection/host-status-probe-operations'
import { readHostStatusReply } from '../../query/host-status-query'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'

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
): AttachmentTextRead {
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
    () => recomputeOn([epoch, clientState], () => createMobileChatAttachmentReader(client)),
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

/** Reads one range. A range asked for again on a new connection is still refused if the file changed: it names the snapshot. */
export function createMobileChatAttachmentReader(
  client: AttachmentReaderClient | null
): AttachmentTextRead {
  let status: { epoch: string; reply: ReturnType<typeof readHostStatusReply> } | undefined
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
      status = {
        epoch,
        reply: readHostStatusReply(client, {
          signal,
          timeoutMs: 15_000,
          failWhenDisconnected: true,
          beforeSend
        })
      }
    }
    const statusReply = await sharedPromiseSettlementWaiters(status.reply).wait({
      signal,
      timeoutMs: 15_000
    })
    signal?.throwIfAborted()
    beforeSend()
    const runtimeId = statusReply._meta?.runtimeId
    const host = hostStatusProbe.interpret(statusReply)
    if (
      !host.accepted ||
      !host.value?.capabilities?.includes(AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY)
    ) {
      throw new Error(TEXT_ATTACHMENT_HOST_UPDATE_ERROR)
    }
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
    if (runtimeId && reply._meta?.runtimeId !== runtimeId) {
      throw new Error('The attachment host changed. Close it and reopen it.')
    }
    const chunk = textRead.interpret(reply)
    if (!chunk) {
      throw new Error(
        'Unable to read this attachment. Reconnect and try again. The file may have been removed or changed.'
      )
    }
    return chunk
  }
  const repeat = client && readsAcrossReconnects(client)
  return Object.assign(
    async (request: Parameters<typeof textRead.request>[1], signal?: AbortSignal) => {
      if (!client || !repeat) {
        return assertCurrent()
      }
      return repeat(signal, () => readOnce(client, request, signal))
    },
    { assertCurrent: () => assertCurrent() }
  )
}
