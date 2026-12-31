// A chat's files on the computer that keeps the chat, as the phone saves, restores and previews them.
import * as z from 'zod'
import {
  AGENT_SESSION_ATTACHMENT_CHUNK_BYTES,
  AGENT_SESSION_ATTACHMENT_MAX_BYTES
} from '../../../../src/shared/agent-session/agent-session-attachments'
import {
  type CHAT_FILE_COVER_CAPABILITY,
  CHAT_FILE_EDIT_CAPABILITY
} from '../../../../src/shared/chat-files/chat-file-capabilities'
import {
  ChatFileSaveResultSchema,
  ChatFileVersionsSchema,
  type ChatFileBase,
  type ChatFileSaveResult,
  type ChatFileVersion
} from '../../../../src/shared/chat-files/chat-file-edit'
import {
  ChatFileCoverSchema,
  type ChatFileCover
} from '../../../../src/shared/chat-files/chat-file-cover'
import { concatBytes } from '../../../../src/shared/remote-runtime/e2ee/e2ee-byte-arrays'
import { readHostStatusReply } from '../../query/host-status-query'
import { readProbedHostCapabilities } from '../../transport/connection/host-status-probe-operations'
import {
  decodeCanonicalBase64Bytes,
  encodeBase64Bytes
} from '../../transport/encryption/base64-byte-codec'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

const OPTIONS = { timeoutMs: 30_000, failWhenDisconnected: true }

const saveStart = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.save-start',
    method: 'agentSessionAttachment.saveStart',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-upload', z.looseObject({ uploadId: z.string() }))
  })
)
const saveAppend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.save-append',
    method: 'agentSessionAttachment.uploadAppend',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-chunk-appended', z.unknown())
  })
)
const saveVersion = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.save-version',
    method: 'agentSessionAttachment.saveVersion',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-saved', ChatFileSaveResultSchema)
  })
)
const versionList = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.versions',
    method: 'agentSessionAttachment.versions',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-versions', ChatFileVersionsSchema)
  })
)
const versionRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.read-version',
    method: 'agentSessionAttachment.readVersion',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'chat-file-version-chunk',
      z.looseObject({ contentBase64: z.string(), eof: z.boolean() })
    )
  })
)
const versionRestore = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.restore-version',
    method: 'agentSessionAttachment.restoreVersion',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-restored', ChatFileSaveResultSchema)
  })
)
const coverRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.cover',
    method: 'agentSessionAttachment.cover',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-cover', ChatFileCoverSchema)
  })
)

export async function hostOffersChatFiles(
  client: RpcClient,
  capability:
    | typeof CHAT_FILE_EDIT_CAPABILITY
    | typeof CHAT_FILE_COVER_CAPABILITY = CHAT_FILE_EDIT_CAPABILITY
): Promise<boolean> {
  const capabilities = readProbedHostCapabilities(await readHostStatusReply(client, OPTIONS))
  return capabilities?.includes(capability) === true
}

/** Saves a chat's file as its next version. Large content goes up in parts first. */
export async function saveMobileChatFile(
  client: RpcClient,
  request: {
    path: string
    content: Uint8Array
    base?: ChatFileBase
    overwrite?: boolean
    aside?: boolean
  }
): Promise<ChatFileSaveResult> {
  const { path, content, base, overwrite, aside } = request
  const chunk = (offset: number): string =>
    encodeBase64Bytes(content.subarray(offset, offset + AGENT_SESSION_ATTACHMENT_CHUNK_BYTES))
  let sent: { contentBase64: string } | { uploadId: string } = { contentBase64: chunk(0) }
  if (content.length > AGENT_SESSION_ATTACHMENT_CHUNK_BYTES) {
    const { uploadId } = saveStart.interpret(
      await saveStart.request(client, { path, byteLength: content.length }, OPTIONS)
    )
    for (let offset = 0; offset < content.length; offset += AGENT_SESSION_ATTACHMENT_CHUNK_BYTES) {
      saveAppend.interpret(
        await saveAppend.request(
          client,
          { uploadId, offset, contentBase64: chunk(offset) },
          OPTIONS
        )
      )
    }
    sent = { uploadId }
  }
  return saveVersion.interpret(
    await saveVersion.request(
      client,
      {
        path,
        ...sent,
        ...(base ? { base } : {}),
        ...(overwrite ? { overwrite: true as const } : {}),
        ...(aside ? { aside: true as const } : {})
      },
      OPTIONS
    )
  )
}

export async function listMobileChatFileVersions(
  client: RpcClient,
  path: string
): Promise<ChatFileVersion[]> {
  return versionList.interpret(await versionList.request(client, { path }, OPTIONS)).versions
}

export async function readMobileChatFileVersion(
  client: RpcClient,
  path: string,
  revision: number,
  signal: AbortSignal
): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let offset = 0
  while (offset <= AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
    signal.throwIfAborted()
    const read = versionRead.interpret(
      await versionRead.request(client, { path, revision, offset }, { ...OPTIONS, signal })
    )
    const bytes = decodeCanonicalBase64Bytes(read.contentBase64)
    if (!bytes) {
      break
    }
    parts.push(bytes)
    offset += bytes.length
    if (read.eof || bytes.length === 0) {
      return concatBytes(parts)
    }
  }
  throw new Error('Unreadable version')
}

export async function restoreMobileChatFileVersion(
  client: RpcClient,
  path: string,
  revision: number,
  base?: ChatFileBase
): Promise<ChatFileSaveResult> {
  return versionRestore.interpret(
    await versionRestore.request(client, { path, revision, ...(base ? { base } : {}) }, OPTIONS)
  )
}

export async function readMobileChatFileCover(
  client: RpcClient,
  path: string,
  maxEdge: number
): Promise<ChatFileCover> {
  return coverRead.interpret(await coverRead.request(client, { path, maxEdge }, OPTIONS))
}
