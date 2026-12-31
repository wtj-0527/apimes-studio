// A chat's files on the computer that keeps the chat: read, saved and restored by path.
import { getPairedWebClientEnvironmentId } from '@/app-shell/platform/paired-web-client-host'
import { encodeBase64Bytes } from '@/lib/base64-bytes'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { captureRuntimeEnvironmentRequestRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import {
  AGENT_SESSION_ATTACHMENT_CHUNK_BYTES,
  AGENT_SESSION_ATTACHMENT_MAX_BYTES
} from '#shared/agent-session/agent-session-attachments'
import {
  attachmentBase64Ranges,
  AttachmentOverSizeLimitError
} from '#shared/agent-session/agent-session-attachment-paged-read'
import { errorMessage } from '#shared/errors/error-message'
import { attachmentTextBytes } from '#shared/attachment-text/attachment-text-source'
import {
  type CHAT_FILE_COVER_CAPABILITY,
  CHAT_FILE_EDIT_CAPABILITY
} from '#shared/chat-files/chat-file-capabilities'
import {
  ChatFileSaveResultSchema,
  ChatFileVersionsSchema,
  isChatFileNoOriginalError,
  type ChatFileBase,
  type ChatFileSaveResult,
  type ChatFileVersion
} from '#shared/chat-files/chat-file-edit'
import { ChatFileCoverSchema, type ChatFileCover } from '#shared/chat-files/chat-file-cover'
import type { ChatFileAttempt } from '#shared/chat-files/chat-file-attempt'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'

const CALL_TIMEOUT_MS = 30_000

type ChatFileCapability = typeof CHAT_FILE_EDIT_CAPABILITY | typeof CHAT_FILE_COVER_CAPABILITY

type Environments = Parameters<typeof getPairedWebClientEnvironmentId>[0]
let readEnvironments = (): Environments => ({})

export function registerChatFileEnvironments(read: () => Environments): void {
  readEnvironments = read
}

/** The computer a target means here: in a browser, `local` is the paired one. */
export function chatFileEnvironmentId(target: RuntimeClientTarget): string | null {
  return target.kind === 'environment'
    ? target.environmentId
    : getPairedWebClientEnvironmentId(readEnvironments())
}

export async function hostOffersChatFiles(
  target: RuntimeClientTarget,
  capability: ChatFileCapability = CHAT_FILE_EDIT_CAPABILITY
): Promise<boolean> {
  const environmentId = chatFileEnvironmentId(target)
  return environmentId === null
    ? true
    : runtimeEnvironmentSupportsCapability(environmentId, capability, 15_000)
}

/** Files whose chat was seen to hold them as they were sent; the host checks it again at every save. */
const keptOriginals = new Set<string>()

/** Why edits of a chat's file can't go into the chat: its host is older, or it holds no original of it. */
export type ChatFileRefusal = 'host' | 'original'

export async function chatFileRefusalOf(
  target: RuntimeClientTarget,
  path: string
): Promise<ChatFileRefusal | null> {
  if (!(await hostOffersChatFiles(target))) {
    return 'host'
  }
  const key = originalKey(target, path)
  if (!keptOriginals.has(key)) {
    if ((await listChatFileVersions(target, path)).length === 0) {
      return 'original'
    }
    keptOriginals.add(key)
  }
  return null
}

/** What saves of each listed file must name, as its chat last said. */
const eras = new Map<string, string>()
export const chatFileEraOf = (target: RuntimeClientTarget, path: string): string | undefined =>
  eras.get(originalKey(target, path))

const originalKey = (target: RuntimeClientTarget, path: string): string =>
  JSON.stringify([chatFileEnvironmentId(target), path])

/** One request that writes: its answer says whether what saves must name has changed. */
async function writeWhileOriginalKept(
  target: RuntimeClientTarget,
  path: string,
  write: () => Promise<unknown>
): Promise<ChatFileSaveResult> {
  try {
    const result = ChatFileSaveResultSchema.parse(await write())
    if (result.status === 'resync') {
      eras.set(originalKey(target, path), result.era)
    }
    return result
  } catch (error) {
    if (isChatFileNoOriginalError(errorMessage(error))) {
      keptOriginals.delete(originalKey(target, path))
    }
    throw error
  }
}

export type ChatFileSaveRequest = {
  path: string
  content: Uint8Array
  base?: ChatFileBase
  attempt: ChatFileAttempt
  overwrite?: boolean
  revive?: boolean
  aside?: boolean
  convert?: boolean
}

/** Saves a chat's file as its next version. Large content goes up in parts first. */
export async function saveChatFile(
  target: RuntimeClientTarget,
  { path, content, base, attempt, overwrite, revive, aside, convert }: ChatFileSaveRequest,
  beforeSend?: () => void
): Promise<ChatFileSaveResult> {
  const options = callOptions(target)
  const chunk = (offset: number): string =>
    encodeBase64Bytes(content.subarray(offset, offset + AGENT_SESSION_ATTACHMENT_CHUNK_BYTES))
  let sent: { contentBase64: string } | { uploadId: string } = { contentBase64: '' }
  if (content.length <= AGENT_SESSION_ATTACHMENT_CHUNK_BYTES) {
    sent = { contentBase64: chunk(0) }
  } else {
    const { uploadId } = await callRuntimeRpc<{ uploadId: string }>(
      target,
      'agentSessionAttachment.saveStart',
      { path, byteLength: content.length },
      options
    )
    for (let offset = 0; offset < content.length; offset += AGENT_SESSION_ATTACHMENT_CHUNK_BYTES) {
      await callRuntimeRpc(
        target,
        'agentSessionAttachment.uploadAppend',
        { uploadId, offset, contentBase64: chunk(offset) },
        options
      )
    }
    sent = { uploadId }
  }
  beforeSend?.()
  return writeWhileOriginalKept(target, path, () =>
    callRuntimeRpc(
      target,
      'agentSessionAttachment.saveVersion',
      {
        path,
        ...sent,
        ...(base ? { base } : {}),
        attempt,
        ...(overwrite ? { overwrite: true } : {}),
        ...(revive ? { revive: true } : {}),
        ...(aside ? { aside: true } : {}),
        ...(convert ? { convert: true } : {})
      },
      options
    )
  )
}

export async function listChatFileVersions(
  target: RuntimeClientTarget,
  path: string
): Promise<ChatFileVersion[]> {
  const listed = await callRuntimeRpc(
    target,
    'agentSessionAttachment.versions',
    { path },
    callOptions(target)
  )
  const { versions, era } = ChatFileVersionsSchema.parse(listed)
  if (era !== undefined) {
    eras.set(originalKey(target, path), era)
  }
  return versions
}

export async function readChatFileVersion(
  target: RuntimeClientTarget,
  path: string,
  revision: number
): Promise<Uint8Array<ArrayBuffer>> {
  const options = callOptions(target)
  const parts: Uint8Array<ArrayBuffer>[] = []
  for (let offset = 0; ;) {
    const read = await callRuntimeRpc<{ contentBase64: string; eof: boolean }>(
      target,
      'agentSessionAttachment.readVersion',
      { path, revision, offset },
      options
    )
    const part = attachmentTextBytes(read.contentBase64)
    parts.push(part)
    offset += part.length
    if (read.eof || part.length === 0) {
      return joined(parts)
    }
  }
}

export async function restoreChatFileVersion(
  target: RuntimeClientTarget,
  path: string,
  revision: number,
  attempt: ChatFileAttempt,
  base?: ChatFileBase
): Promise<ChatFileSaveResult> {
  return writeWhileOriginalKept(target, path, () =>
    callRuntimeRpc(
      target,
      'agentSessionAttachment.restoreVersion',
      { path, revision, attempt, ...(base ? { base } : {}) },
      callOptions(target)
    )
  )
}

export async function readChatFileCoverFrom(
  target: RuntimeClientTarget,
  path: string,
  maxEdge: number
): Promise<ChatFileCover> {
  return ChatFileCoverSchema.parse(
    await callRuntimeRpc(
      target,
      'agentSessionAttachment.cover',
      { path, maxEdge },
      callOptions(target)
    )
  )
}

/** The file as the chat has it now; `too_large` past `maxBytes`. */
export async function readChatFileBytes(
  target: RuntimeClientTarget,
  path: string,
  maxBytes: number = AGENT_SESSION_ATTACHMENT_MAX_BYTES
): Promise<{ kind: 'ok'; bytes: Uint8Array<ArrayBuffer> } | { kind: 'too_large'; size: number }> {
  const options = callOptions(target)
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for await (const range of attachmentBase64Ranges(
      async (request) => {
        const read = await callRuntimeRpc<{ size: number }>(
          target,
          'agentSessionAttachment.readTextChunk',
          request,
          options
        )
        size = read.size
        return read
      },
      path,
      maxBytes,
      { concurrency: 2 }
    )) {
      parts.push(attachmentTextBytes(range.base64))
    }
  } catch (error) {
    if (error instanceof AttachmentOverSizeLimitError) {
      return { kind: 'too_large', size }
    }
    throw error
  }
  return { kind: 'ok', bytes: joined(parts) }
}

/** Pinned before the first call, so a new pairing can't move the rest to another computer. */
function callOptions(target: RuntimeClientTarget): {
  timeoutMs: number
  expectedEnvironmentPairingRevision?: number
} {
  return {
    timeoutMs: CALL_TIMEOUT_MS,
    ...(target.kind === 'environment'
      ? {
          expectedEnvironmentPairingRevision: captureRuntimeEnvironmentRequestRevision(
            target.environmentId
          )
        }
      : {})
  }
}

function joined(parts: readonly Uint8Array<ArrayBuffer>[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}
