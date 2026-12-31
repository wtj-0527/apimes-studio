import { Platform } from 'react-native'
import { errorMessage } from '../../../../src/shared/errors/error-message'
import { attachmentDownloadChunkSchema } from '../../../../src/shared/attachment-text/attachment-download-chunk'
import {
  findSavedCopies,
  savedFileHasBytes
} from '../../../modules/apimes-mobile-web-shell/src/index'
import { createMobileChatAttachmentReader } from '../../files/attachments/mobile-chat-attachment-read'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { readAndroidSaveFolder } from '../file-sharing/save-android-attachment'
import {
  hostFileRequestPath,
  type HostFileRequest
} from '../host-file-handoff/native-host-file-handoff'
import { safeStageBasename } from '../host-file-handoff/safe-stage-basename'
import { downloadKey } from './download-file'
import { rememberDownload, savedDownload } from './download-results'

const SAMPLE_BYTES = 64 * 1024
// Same-named copies already found to be other files, so a scrolled chat doesn't ask the computer again.
const otherFiles = new Map<string, string>()
const searches = new Map<string, Promise<boolean>>()

/** Finds a copy saved before its record was lost (or kept), matching name, size and sampled bytes. */
async function recover(
  hostId: string,
  key: string,
  request: Extract<HostFileRequest, { attachmentPath: string }>,
  client: RpcClient | null
): Promise<boolean> {
  const name = safeStageBasename(request.attachmentPath)
  const copies = await findSavedCopies(name, await readAndroidSaveFolder())
  const seen = copies.map(({ uri, size }) => `${uri} ${size}`).join('\n')
  if (!copies.length || otherFiles.get(key) === seen || client?.getState() !== 'connected') {
    return false
  }
  const read = createMobileChatAttachmentReader(
    request.executionHost ? scopeRpcClientToExecutionHost(client, request.executionHost) : client
  )
  let expectedSnapshot: string | undefined
  async function sample(offset: number, length = SAMPLE_BYTES) {
    const chunk = attachmentDownloadChunkSchema.parse(
      await read({
        path: request.attachmentPath,
        offset,
        length,
        download: true,
        ...(expectedSnapshot ? { expectedSnapshot } : {})
      })
    )
    expectedSnapshot = chunk.snapshot
    return { offset, size: chunk.size, base64: chunk.contentBase64 }
  }
  const { size } = await sample(0, 1)
  const sameSize = copies.filter((copy) => copy.size === size)
  if (size > 0 && sameSize.length) {
    const last = Math.max(0, size - SAMPLE_BYTES)
    const offsets = new Set([0, Math.floor(last / 2), last])
    const samples = await Promise.all(Array.from(offsets, (offset) => sample(offset)))
    for (const { uri, mime, folderUri } of sameSize) {
      const matches = await Promise.all(
        samples.map((part) => savedFileHasBytes(uri, part.offset, part.base64).catch(() => false))
      )
      if (matches.every(Boolean)) {
        await rememberDownload({ hostId, key }, { uri, name, mime, folderUri, size })
        return true
      }
    }
  }
  otherFiles.set(key, seen)
  return false
}

/** Where a download is on this phone, by its record or, for a chat attachment without one, by its content. */
export async function locateDownload(
  hostId: string,
  request: HostFileRequest,
  client: RpcClient | null
) {
  const key = downloadKey(hostId, request)
  const path = hostFileRequestPath(request)
  const recorded = await savedDownload(hostId, key, path)
  if (
    Platform.OS !== 'android' ||
    !('attachmentPath' in request) ||
    // A copy of another version can match this one's size and samples.
    request.revision ||
    (recorded.status !== 'unrecorded' && recorded.status !== 'missing')
  ) {
    return recorded
  }
  let search = searches.get(key)
  if (!search) {
    search = recover(hostId, key, request, client)
      .catch((error: unknown) => {
        console.warn('[downloads] could not look for a saved copy:', errorMessage(error))
        return false
      })
      .finally(() => searches.delete(key))
    searches.set(key, search)
  }
  return (await search) ? savedDownload(hostId, key, path) : recorded
}
