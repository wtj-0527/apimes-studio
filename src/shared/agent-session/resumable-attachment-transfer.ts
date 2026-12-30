import {
  AGENT_SESSION_ATTACHMENT_CHUNK_BYTES,
  CHAT_UPLOAD_LIMITS,
  base64DecodedByteLength,
  type AgentSessionAttachmentUploadCommitResult as Stored,
  type AgentSessionAttachmentUploadStartResult as Slot
} from './agent-session-attachments'

import { createUploadPace } from './attachment-upload-pace'
import {
  AGENT_SESSION_ATTACHMENT_UPLOAD_PIPELINE_WINDOW,
  createAttachmentChunkPipeline
} from './agent-session-attachment-upload-pipeline'

export type Transfer = {
  size: number
  resume: boolean
  pipelined?: boolean
  read: (offset: number, size: number) => Promise<string>
  start: () => Promise<Slot>
  append: (uploadId: string, offset: number, contentBase64: string) => Promise<number>
  commit: (uploadId: string) => Promise<Stored>
  abort: (uploadId: string) => Promise<unknown>
  progress: (bytes: number, restarted: boolean) => void
  paused?: () => boolean
  cancelled: () => boolean
  previous?: number
}

function checkActive(source: Transfer) {
  if (source.cancelled()) {
    throw new Error('cancel')
  }
  if (source.paused?.()) {
    throw new Error('paused')
  }
}

async function appendFileWindow(
  source: Transfer,
  uploadId: string,
  initial: number,
  startMs: number
) {
  const width = source.pipelined ? AGENT_SESSION_ATTACHMENT_UPLOAD_PIPELINE_WINDOW : 1
  // A third of a regular chunk fits below the relay's 256 KiB high water even after two base64 layers.
  const maximum = source.pipelined
    ? AGENT_SESSION_ATTACHMENT_CHUNK_BYTES / 3
    : AGENT_SESSION_ATTACHMENT_CHUNK_BYTES
  const restarted = initial === 0 && (source.previous ?? 0) > 0
  let confirmed = initial
  const replies = new Map<number, number>()
  source.progress(confirmed, restarted)
  const pace = createUploadPace(width, maximum, startMs)
  let nextDispatch = 0
  const pipeline = createAttachmentChunkPipeline(async (content, offset, dispatched) => {
    checkActive(source)
    const sent = performance.now()
    const reply = source.append(uploadId, offset, content)
    dispatched()
    const end = offset + base64DecodedByteLength(content)
    if ((await reply) !== end) {
      throw new Error('length')
    }
    // The file may have been removed while this reply was on its way.
    checkActive(source)
    pace.observe(end - offset, sent, performance.now())
    replies.set(offset, end)
    while (replies.has(confirmed)) {
      const next = replies.get(confirmed)!
      replies.delete(confirmed)
      confirmed = next
      source.progress(confirmed, restarted)
    }
  }, width)
  try {
    for (let offset = initial; offset < source.size || source.size === 0;) {
      checkActive(source)
      const size = Math.min(pace.chunkBytes(), source.size - offset)
      const content = size ? await source.read(offset, size) : ''
      if (base64DecodedByteLength(content) !== size) {
        throw new Error('length')
      }
      if (offset !== initial) {
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(1, nextDispatch - performance.now()))
        )
      }
      await pipeline.push(content, offset)
      offset += size
      if (offset === source.size) {
        break
      }
      nextDispatch = performance.now() + pace.gapMs()
    }
  } catch (error) {
    await pipeline.flush().catch(() => undefined)
    throw error
  }
  await pipeline.flush()
  checkActive(source)
  if (confirmed !== source.size) {
    throw new Error('length')
  }
}

export async function transferFile(source: Transfer) {
  if (
    source.size > (source.resume ? CHAT_UPLOAD_LIMITS.fileBytes : CHAT_UPLOAD_LIMITS.legacyBytes)
  ) {
    throw new Error(source.resume ? 'size' : 'legacy')
  }
  const started = performance.now()
  const slot = await source.start()
  const startMs = performance.now() - started
  const { uploadId } = slot
  if (slot.committed) {
    if (slot.committed.byteLength !== source.size) {
      throw new Error('length')
    }
    return slot.committed
  }
  const offset = slot.receivedBytes ?? 0
  try {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.size) {
      throw new Error('offset')
    }
    checkActive(source)
    await appendFileWindow(source, uploadId, offset, startMs)
    const stored = await source.commit(uploadId)
    if (stored.byteLength !== source.size) {
      throw new Error('length')
    }
    return stored
  } catch (error) {
    if (source.cancelled() || !source.resume) {
      await source.abort(uploadId).catch(() => undefined)
    }
    throw error
  }
}
