// A chat's files on the computer that keeps the chat, as the phone saves, restores and previews them.
import * as z from 'zod'
import {
  AGENT_SESSION_ATTACHMENT_CHUNK_BYTES,
  AGENT_SESSION_ATTACHMENT_MAX_BYTES
} from '../../../../src/shared/agent-session/agent-session-attachments'
import {
  type CHAT_FILE_COVER_CAPABILITY,
  CHAT_FILE_EDIT_CAPABILITY
} from '../../../../src/shared/agent-session/capabilities/chat-file-capabilities'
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
import type { ChatFileAttempt } from '../../../../src/shared/chat-files/chat-file-attempt'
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
const copyCommit = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'chat-file.copy-commit',
    method: 'agentSessionAttachment.uploadCommit',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('chat-file-copy', z.looseObject({ path: z.string() }))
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

async function uploadContent(
  client: RpcClient,
  path: string,
  content: Uint8Array
): Promise<string> {
  const { uploadId } = saveStart.interpret(
    await saveStart.request(client, { path, byteLength: content.length }, OPTIONS)
  )
  for (let offset = 0; offset < content.length; offset += AGENT_SESSION_ATTACHMENT_CHUNK_BYTES) {
    const chunk = content.subarray(offset, offset + AGENT_SESSION_ATTACHMENT_CHUNK_BYTES)
    saveAppend.interpret(
      await saveAppend.request(
        client,
        { uploadId, offset, contentBase64: encodeBase64Bytes(chunk) },
        OPTIONS
      )
    )
  }
  return uploadId
}

/** Puts a text beside the chat's file under the same name, for the phone to download; the host drops
 *  it again once no message names it. Answers its path. */
export async function storeMobileChatFileCopy(
  client: RpcClient,
  path: string,
  content: Uint8Array
): Promise<string> {
  const uploadId = await uploadContent(client, path, content)
  return copyCommit.interpret(await copyCommit.request(client, { uploadId }, OPTIONS)).path
}

/** What saves of each listed file must name, as its chat last said. */
const eras = new Map<string, string>()
export const mobileChatFileEraOf = (path: string): string | undefined => eras.get(path)

function notingEra(path: string, result: ChatFileSaveResult): ChatFileSaveResult {
  if (result.status === 'resync') {
    eras.set(path, result.era)
  }
  return result
}

/** Saves a chat's file as its next version. Large content goes up in parts first. */
export async function saveMobileChatFile(
  client: RpcClient,
  request: {
    path: string
    content: Uint8Array
    base?: ChatFileBase
    attempt: ChatFileAttempt
    overwrite?: boolean
    revive?: boolean
    aside?: boolean
  }
): Promise<ChatFileSaveResult> {
  const { path, content, base, attempt, overwrite, revive, aside } = request
  const sent =
    content.length > AGENT_SESSION_ATTACHMENT_CHUNK_BYTES
      ? { uploadId: await uploadContent(client, path, content) }
      : { contentBase64: encodeBase64Bytes(content) }
  const answer = await saveVersion.request(
    client,
    {
      path,
      ...sent,
      ...(base ? { base } : {}),
      attempt,
      ...(overwrite ? { overwrite: true as const } : {}),
      ...(revive ? { revive: true as const } : {}),
      ...(aside ? { aside: true as const } : {})
    },
    OPTIONS
  )
  return notingEra(path, saveVersion.interpret(answer))
}

export async function listMobileChatFileVersions(
  client: RpcClient,
  path: string
): Promise<ChatFileVersion[]> {
  const { versions, era } = versionList.interpret(
    await versionList.request(client, { path }, OPTIONS)
  )
  if (era !== undefined) {
    eras.set(path, era)
  }
  return versions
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
  attempt: ChatFileAttempt,
  base?: ChatFileBase
): Promise<ChatFileSaveResult> {
  const answer = await versionRestore.request(
    client,
    { path, revision, attempt, ...(base ? { base } : {}) },
    OPTIONS
  )
  return notingEra(path, versionRestore.interpret(answer))
}

export async function readMobileChatFileCover(
  client: RpcClient,
  path: string,
  maxEdge: number
): Promise<ChatFileCover> {
  return coverRead.interpret(await coverRead.request(client, { path, maxEdge }, OPTIONS))
}
