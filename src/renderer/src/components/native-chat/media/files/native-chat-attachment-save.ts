import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { attachmentTextBytes } from '../../../../../../shared/attachment-text/attachment-text-source'

/** `savedPath` is null in the web client, where the browser keeps the file. */
export type NativeChatAttachmentSave =
  | { canceled: true }
  | { canceled: false; savedPath: string | null }

type SaveChunks = Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>

/** Save dialog on desktop, a download in the web client; chunks are bytes or base64 that decodes alone.
 *  `assertCurrent` throws once the preview closed. `besideImages` are saved next to the file, whose
 *  chunks may depend on the names they got there. */
export async function saveNativeChatAttachment(
  name: string,
  chunks: SaveChunks | ((besideNames: Readonly<Record<string, string>>) => SaveChunks),
  assertCurrent: () => void = () => {},
  besideImages: string[] = [],
  /** Straight to Downloads, without asking where. */
  toDownloads = false
): Promise<NativeChatAttachmentSave> {
  if (isWebClientLocation()) {
    const parts: Uint8Array<ArrayBuffer>[] = []
    for await (const chunk of typeof chunks === 'function' ? chunks({}) : chunks) {
      parts.push(typeof chunk === 'string' ? attachmentTextBytes(chunk) : new Uint8Array(chunk))
    }
    assertCurrent()
    downloadNativeChatBlob(new Blob(parts), name)
    return { canceled: false, savedPath: null }
  }
  const output = await window.api.fs.startDownloadedFile({
    suggestedName: name,
    ...(besideImages.length > 0 ? { besideImages } : {}),
    ...(toDownloads ? { toDownloads } : {})
  })
  if (output.canceled) {
    return { canceled: true }
  }
  let finished = false
  try {
    const contents = typeof chunks === 'function' ? chunks(output.besideNames ?? {}) : chunks
    for await (const chunk of contents) {
      assertCurrent()
      const contentBase64 =
        typeof chunk === 'string'
          ? chunk
          : btoa(Array.from(chunk, (byte) => String.fromCharCode(byte)).join(''))
      if (contentBase64) {
        await window.api.fs.appendDownloadedFileChunk({
          transferId: output.transferId,
          contentBase64
        })
      }
    }
    assertCurrent()
    const saved = await window.api.fs.finishDownloadedFile({ transferId: output.transferId })
    finished = true
    return { canceled: false, savedPath: saved.destinationPath }
  } finally {
    if (!finished) {
      await window.api.fs.cancelDownloadedFile({ transferId: output.transferId }).catch(() => {})
    }
  }
}

/** Hands a blob to the browser's downloads as `name`. */
export function downloadNativeChatBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

const SAVE_CHUNK_BYTES = 384 * 1024

export function* attachmentSaveChunks(bytes: Uint8Array): Generator<Uint8Array> {
  for (let offset = 0; offset < bytes.length; offset += SAVE_CHUNK_BYTES) {
    yield bytes.subarray(offset, offset + SAVE_CHUNK_BYTES)
  }
}
