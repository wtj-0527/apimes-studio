import { Directory, File, FileMode, Paths } from 'expo-file-system'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../src/shared/agent-session/agent-session-attachments'
import { encodeBase64Bytes } from '../../transport/encryption/base64-byte-codec'
import { downloadKey, type DownloadRecord } from './download-file'

function folder(hostId: string) {
  return new Directory(Paths.cache, 'chat-media', bytesToHex(sha256(hostId)))
}

export function clearSavedMedia(hostId: string) {
  const dir = folder(hostId)
  if (dir.exists) {
    dir.delete()
  }
}

// Keep only original transfer bytes. A file in the public Downloads folder can be replaced by another app.
export function retainSavedMedia(task: DownloadRecord) {
  try {
    const file = new File(task.dir, 'ready', task.name)
    if (!file.exists || file.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
      return
    }
    const dir = folder(task.hostId)
    dir.create({ intermediates: true, idempotent: true })
    const target = new File(dir, bytesToHex(sha256(task.key)))
    if (target.exists) {
      target.delete()
    }
    file.moveSync(target)
    const entries = dir
      .list()
      .filter((entry): entry is File => entry instanceof File && entry.uri !== target.uri)
    let total = target.size
    let count = 1
    for (const entry of entries.sort(
      (a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0)
    )) {
      total += entry.size
      if (++count > 64 || total > 3 * AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        entry.delete()
      }
    }
  } catch {
    // Cache eviction must never fail a completed save.
  }
}

export async function readSavedMedia(
  hostId: string,
  request: {
    attachmentPath: string
    executionHost?: `runtime:${string}`
    revision?: number
    offset: number
    length: number
  }
) {
  const key = downloadKey(hostId, request)
  const file = new File(folder(hostId), bytesToHex(sha256(key)))
  if (!file.exists) {
    return undefined
  }
  const size = file.size
  if (request.offset > size || size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
    return undefined
  }
  const snapshot = bytesToHex(sha256(JSON.stringify([key, size, file.modificationTime])))
  const handle = file.open(FileMode.ReadOnly)
  try {
    handle.offset = request.offset
    const bytes = await handle.readBytes(Math.min(request.length, size - request.offset))
    return {
      snapshot,
      size,
      contentBase64: encodeBase64Bytes(bytes),
      bytesRead: bytes.length,
      eof: request.offset + bytes.length === size
    }
  } finally {
    handle.close()
  }
}
