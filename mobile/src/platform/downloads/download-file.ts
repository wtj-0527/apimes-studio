import { Directory, File, FileMode, Paths } from 'expo-file-system'
import {
  attachmentBase64Ranges,
  AttachmentOverSizeLimitError
} from '../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import {
  createMobileChatAttachmentReader,
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR
} from '../../files/attachments/mobile-chat-attachment-read'
import {
  downloadMobileFileMedia,
  MobileMediaHostOutdatedError,
  MobileMediaTooLargeError
} from '../../files/media/mobile-file-media-download'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { fileShareParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import { decodeCanonicalBase64Bytes } from '../../transport/encryption/base64-byte-codec'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import {
  hostFileRequestPath,
  type HostFileRequest
} from '../host-file-handoff/native-host-file-handoff'
import { safeStageBasename } from '../host-file-handoff/safe-stage-basename'
import { randomV4Uuid } from '../random-v4-uuid'
import { EXPIRES_AFTER, MAX_DOWNLOAD, checkedOffset } from './download-state'

export function downloadKey(hostId: string, r: HostFileRequest) {
  return JSON.stringify([
    hostId,
    r.executionHost,
    'attachmentPath' in r ? null : r.worktreeId,
    hostFileRequestPath(r),
    // A copy of an earlier version is another file.
    ...('attachmentPath' in r && r.revision ? [r.revision] : [])
  ])
}
function root() {
  return new Directory(Paths.cache, 'apimes-downloads')
}
export function downloadRecord(
  hostId: string,
  peer: string,
  request: HostFileRequest,
  id = randomV4Uuid(),
  created = Date.now()
) {
  const dir = new Directory(root(), id)
  const name = safeStageBasename(hostFileRequestPath(request))
  const key = downloadKey(hostId, request)
  return { id, dir, name, key, hostId, peer, request, created }
}
export type DownloadRecord = ReturnType<typeof downloadRecord>
export function saveRequest({ dir, hostId, peer, request, created }: DownloadRecord) {
  new File(dir, 'request.json').writeSync(
    JSON.stringify({ hostId, peer, request: { ...request, action: 'open' }, created })
  )
}
export function persist(record: DownloadRecord) {
  record.dir.create({ intermediates: true })
  try {
    saveRequest(record)
  } catch (error) {
    record.dir.delete()
    throw error
  }
}
export function restoredProgress(record: DownloadRecord) {
  try {
    const [total] = JSON.parse(new File(record.dir, 'source').textSync())
    const part = new File(record.dir, 'part')
    const bytes = part.exists
      ? part.size
      : new File(new Directory(record.dir, 'ready'), record.name).size
    if (Number.isSafeInteger(total) && bytes >= 0 && bytes <= total) {
      return { bytes, total }
    }
  } catch {
    /* The first range may not have arrived. */
  }
  return undefined
}

// Only a verified, fully written file is renamed into ready.
export function readyDownload(record: DownloadRecord) {
  const file = new File(new Directory(record.dir, 'ready'), record.name)
  if (!file.exists) {
    return
  }
  return file.size === restoredProgress(record)?.total ? file : undefined
}

export function restore() {
  const base = root()
  const records: DownloadRecord[] = []
  if (!base.exists) {
    return records
  }
  for (const dir of base.list()) {
    if (!(dir instanceof Directory)) {
      continue
    }
    try {
      const data = JSON.parse(new File(dir, 'request.json').textSync())
      const request = fileShareParamsSchema.parse(data.request)
      if (
        request.action === 'open' &&
        typeof data.hostId === 'string' &&
        typeof data.peer === 'string' &&
        Number.isSafeInteger(data.created) &&
        Date.now() -
          Math.max(
            data.created,
            new File(dir, 'part').modificationTime ?? 0,
            new File(new Directory(dir, 'ready'), safeStageBasename(hostFileRequestPath(request)))
              .modificationTime ?? 0
          ) <
          EXPIRES_AFTER
      ) {
        records.push(downloadRecord(data.hostId, data.peer, request, dir.name, data.created))
        continue
      }
    } catch {
      /* Incomplete journal entry. */
    }
    try {
      dir.delete()
    } catch {
      /* Retry the sweep at next launch. */
    }
  }
  return records.sort((a, b) => a.created - b.created)
}
export async function transfer(
  record: DownloadRecord,
  client: RpcClient,
  signal: AbortSignal,
  progress: (bytes: number, total: number) => void,
  changed: () => void
) {
  const { dir, name, request } = record
  const scoped = request.executionHost
    ? scopeRpcClientToExecutionHost(client, request.executionHost)
    : client
  const part = new File(dir, 'part')
  const marker = new File(dir, 'source')
  const output = new Directory(dir, 'ready')
  const ready = new File(output, name)
  let handle: ReturnType<File['open']> | undefined
  let expected = -1
  let written = 0
  function begin(size: number, identity: unknown) {
    signal.throwIfAborted()
    expected = size
    const stamp = JSON.stringify([size, identity])
    const previous = marker.exists ? marker.textSync() : null
    if (ready.exists) {
      new File(output, name).moveSync(part)
    }
    const length = part.exists ? part.size : 0
    written = checkedOffset(size, stamp, previous, length, Paths.availableDiskSpace)
    if (!written) {
      part.create({ overwrite: true })
      marker.writeSync(stamp)
      if (previous !== null && previous !== stamp) {
        changed()
      }
    }
    handle = part.open(FileMode.ReadWrite)
    handle.offset = written
    progress(written, size)
    return written
  }
  function append(bytes: Uint8Array) {
    signal.throwIfAborted()
    if (!handle || written + bytes.length > expected) {
      throw new Error('Invalid file range')
    }
    handle.writeBytesSync(bytes)
    written += bytes.length
    if (handle.offset !== written) {
      throw new Error('Incomplete disk write')
    }
    progress(written, expected)
  }
  try {
    if ('attachmentPath' in request) {
      const read = createMobileChatAttachmentReader(scoped)
      for await (const range of attachmentBase64Ranges(
        (r) => read({ ...r, download: true }, signal),
        request.attachmentPath,
        MAX_DOWNLOAD,
        { download: true, resume: begin }
      )) {
        const bytes = decodeCanonicalBase64Bytes(range.base64)
        if (!bytes || written + bytes.length !== range.offset) {
          throw new Error('Invalid attachment range')
        }
        append(bytes)
      }
    } else {
      await downloadMobileFileMedia(
        scoped,
        request,
        { append, finish: () => part.uri, dispose: () => {} },
        signal,
        () => {},
        {
          allowEmpty: true,
          maxBytes: MAX_DOWNLOAD,
          resume: (stat) => begin(stat.size, [stat.mtime, stat.ctime])
        }
      )
    }
  } catch (error) {
    if (
      error instanceof MobileMediaHostOutdatedError ||
      (error instanceof Error && error.message === TEXT_ATTACHMENT_HOST_UPDATE_ERROR)
    ) {
      throw new BridgeNativeVerbRefusedError(
        'native_file_host_outdated',
        'Unsupported file transfer'
      )
    }
    if (
      error instanceof MobileMediaTooLargeError ||
      error instanceof AttachmentOverSizeLimitError
    ) {
      throw new BridgeNativeVerbRefusedError('native_media_too_large', 'File too large')
    }
    throw error
  } finally {
    handle?.close()
  }
  signal.throwIfAborted()
  if (written !== expected || part.size !== expected) {
    throw new Error('Incomplete download')
  }
  output.create({ idempotent: true })
  part.moveSync(ready)
  return ready
}
