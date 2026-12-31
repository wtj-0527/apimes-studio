import { extname } from 'node:path'
import type { RuntimeFilePreviewResult } from '../../../shared/file-content/runtime-file-read'
import {
  NodeFileReadTooLargeError,
  readNodeFileHandleWithinLimit
} from '../../../shared/file-content/node-bounded-file-reader'
import { IMAGE_FILE_MIME_TYPES } from '../../../shared/file-preview/image-mime-types'
import {
  LOCAL_PREVIEWABLE_BINARY_MAX_BYTES,
  assertPreviewWithinTransportBudget,
  previewableBinaryByteLimit
} from '../../runtime/files/file-preview-budget'
import { openAttachmentFile } from './agent-session-attachment-real-file'
import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'

const NOT_AN_IMAGE = 'Not an attachment image'
const PREVIEW_TOO_LARGE = 'file_too_large'

export async function readAttachmentPreview(
  rootDir: string,
  filePath: string,
  whenWritten: (filePath: string) => Promise<void>,
  maxContentBytes?: number
): Promise<RuntimeFilePreviewResult> {
  const mimeType = IMAGE_FILE_MIME_TYPES[extname(filePath).toLowerCase()]
  if (!mimeType || !parseAgentSessionAttachmentStorePath(rootDir, filePath)) {
    throw new Error(NOT_AN_IMAGE)
  }
  await whenWritten(filePath)
  let content: string
  try {
    const { handle, canonicalTarget } = await openAttachmentFile(rootDir, filePath)
    try {
      if (IMAGE_FILE_MIME_TYPES[extname(canonicalTarget).toLowerCase()] !== mimeType) {
        throw new Error(NOT_AN_IMAGE)
      }
      const { buffer } = await readNodeFileHandleWithinLimit(
        handle,
        maxContentBytes === undefined
          ? LOCAL_PREVIEWABLE_BINARY_MAX_BYTES
          : previewableBinaryByteLimit(maxContentBytes)
      )
      content = buffer.toString('base64')
    } finally {
      await handle.close()
    }
  } catch (error) {
    // Uniform failures reveal nothing about unrelated server files.
    throw new Error(error instanceof NodeFileReadTooLargeError ? PREVIEW_TOO_LARGE : NOT_AN_IMAGE)
  }
  return assertPreviewWithinTransportBudget(
    { content, isBinary: true, isImage: true, mimeType },
    maxContentBytes
  )
}
