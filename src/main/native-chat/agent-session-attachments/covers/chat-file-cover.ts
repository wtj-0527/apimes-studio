// A small picture of a chat's video or image, so a client elsewhere shows it without reading the file.
import { open, type FileHandle } from 'node:fs/promises'
import { extname } from 'node:path'
import type { ChatFileCover } from '#shared/chat-files/chat-file-cover'
import { openAuthorizedDocPreviewTarget } from '#shared/document-preview/doc-preview-file-access'
import { IMAGE_FILE_MIME_TYPES } from '#shared/file-preview/image-mime-types'
import { mediaFileKind } from '#shared/file-preview/media-mime-types'
import type { RuntimeDesktopSurface } from '../../../runtime/construction/runtime-desktop-surface'
import { realAttachmentFile } from '../agent-session-attachment-real-file'
import { parseAgentSessionAttachmentStorePath } from '../agent-session-attachment-references'

const VIDEO_COVER_BYTES = 60 * 1024
const IMAGE_COVER_BYTES = 200 * 1024
const TOP_LEVEL_BOXES_MAX = 64

export async function readChatFileCover(
  root: string,
  path: string,
  maxEdge: number,
  thumbnail: RuntimeDesktopSurface['fileThumbnail']
): Promise<ChatFileCover> {
  if (path.split(/[\\/]/).includes('..') || !parseAgentSessionAttachmentStorePath(root, path)) {
    throw new Error('Not a committed chat attachment')
  }
  const { handle, canonicalTarget } = await openAuthorizedDocPreviewTarget({
    boundaryPath: root,
    entryPath: path,
    targetPath: path,
    implicitRootPath: null,
    authorizedRootPaths: []
  })
  await handle.close()
  if ((await realAttachmentFile(root, path)) === null) {
    throw new Error('Not a committed chat attachment')
  }
  const media = mediaFileKind(path)
  const video = media === 'video'
  const pictured = video || IMAGE_FILE_MIME_TYPES[extname(path).toLowerCase()] !== undefined
  const [picture, durationSec] = await Promise.all([
    pictured
      ? thumbnail?.(canonicalTarget, maxEdge, video ? VIDEO_COVER_BYTES : IMAGE_COVER_BYTES).catch(
          () => null
        )
      : null,
    media ? movieSeconds(canonicalTarget).catch(() => null) : null
  ])
  return {
    ...(picture
      ? {
          cover: {
            contentBase64: Buffer.from(picture.bytes).toString('base64'),
            mimeType: picture.mimeType,
            width: picture.width,
            height: picture.height
          }
        }
      : {}),
    ...(durationSec ? { durationSec } : {})
  }
}

/** How long an MP4, MOV or M4A plays, from its movie header; null for other formats. */
async function movieSeconds(path: string): Promise<number | null> {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const moov = await findBox(handle, 0, size, 'moov')
    const mvhd = moov && (await findBox(handle, moov.start, moov.end, 'mvhd'))
    if (!mvhd) {
      return null
    }
    const { buffer } = await handle.read(Buffer.alloc(32), 0, 32, mvhd.start)
    const long = buffer[0] === 1
    const timescale = buffer.readUInt32BE(long ? 20 : 12)
    const duration = long ? Number(buffer.readBigUInt64BE(24)) : buffer.readUInt32BE(16)
    return timescale > 0 ? duration / timescale : null
  } finally {
    await handle.close()
  }
}

async function findBox(
  handle: FileHandle,
  from: number,
  end: number,
  type: string
): Promise<{ start: number; end: number } | null> {
  let at = from
  for (let seen = 0; seen < TOP_LEVEL_BOXES_MAX && at + 8 <= end; seen += 1) {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(16), 0, 16, at)
    if (bytesRead < 8) {
      return null
    }
    const short = buffer.readUInt32BE(0)
    const header = short === 1 ? 16 : 8
    const size = short === 1 ? Number(buffer.readBigUInt64BE(8)) : short === 0 ? end - at : short
    if (size < header) {
      return null
    }
    if (buffer.toString('latin1', 4, 8) === type) {
      return { start: at + header, end: Math.min(end, at + size) }
    }
    at += size
  }
  return null
}
