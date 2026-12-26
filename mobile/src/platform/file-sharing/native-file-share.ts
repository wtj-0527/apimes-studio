import type { AttachmentTextChunk } from '../../../../src/shared/attachment-text/attachment-text-source'
import type { FileProgress } from './file-sharer-contract'
import { traceSavedFile } from '../../diagnostics/transfer-failures'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { createDownloadScreenLock } from './download-screen-lock'
import { Platform } from 'react-native'
import { downloadFolderLabels } from './download-folder-labels'
import { saveAndroidAttachment, type SavedAndroidAttachment } from './save-android-attachment'
import {
  openSavedFolder,
  openSavedFile,
  shareFile
} from '../../../modules/apimes-mobile-web-shell/src/index'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { fileShareParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { createNativeHostFileHandoff } from '../host-file-handoff/native-host-file-handoff'

const holdDownload = createDownloadScreenLock({
  activate: activateKeepAwakeAsync,
  deactivate: deactivateKeepAwake
})

// Android's share intent needs a type; iOS reads it from the file's extension.
const UNKNOWN_FILE_MIME = 'application/octet-stream'

// Android: where each chat attachment saved this app run, so Open reaches only files the shell wrote.
const savedFiles = new Map<string, SavedAndroidAttachment>()

function savedFileKey(request: { attachmentPath: string; executionHost?: string }): string {
  return JSON.stringify([request.attachmentPath, request.executionHost ?? ''])
}

async function openSaved(
  saved: SavedAndroidAttachment | undefined,
  folderOnly = false
): Promise<void> {
  if (!saved) {
    traceSavedFile('unrecorded')
    throw new BridgeNativeVerbRefusedError('native_file_not_saved', 'this file was not saved here')
  }
  if (
    folderOnly ||
    /\.apk$/i.test(saved.name) ||
    saved.mime.toLowerCase() === 'application/vnd.android.package-archive'
  ) {
    if (!(await openSavedFolder(saved.uri, saved.folderUri ?? null, downloadFolderLabels()))) {
      traceSavedFile('no_handler')
    }
    return
  }
  try {
    await openSavedFile(saved.uri, saved.name, saved.mime)
  } catch (error) {
    traceSavedFile(
      error instanceof Error && 'code' in error && error.code === 'native_open_no_app'
        ? 'no_handler'
        : 'unavailable'
    )
    throw error
  }
}

// Serves native.file.share: the system share sheet (Save to Files on iOS) for any workspace file up to the download cap.
export function createNativeFileSharer(
  readClient: () => RpcClient | null,
  isFocused: () => boolean,
  hostId?: string
) {
  let queued: string | undefined
  let progress: { bytes: number; total: number } | undefined
  const handoff = createNativeHostFileHandoff({
    folder: 'apimes-studio-file-share',
    noun: 'file',
    outdatedHostCode: 'native_file_host_outdated',
    allowEmpty: true,
    holdDownload,
    readClient,
    isFocused,
    // The image share's native code takes any file: iOS hands the URL to the activity sheet, Android sends the content URI.
    onProgress: (bytes, total) => {
      progress = { bytes, total }
    },
    saveAttachment: async (uri, file, request) => {
      if (Platform.OS !== 'android') {
        return shareFile(uri, file.type || UNKNOWN_FILE_MIME)
      }
      const key = 'attachmentPath' in request ? savedFileKey(request) : null
      const saved = await saveAndroidAttachment(file)
      if (key) {
        savedFiles.set(key, saved)
      }
    },
    present: (uri, file) => shareFile(uri, file.type || UNKNOWN_FILE_MIME)
  })
  return {
    serve: async (
      params: unknown
    ): Promise<{ progress?: FileProgress; media?: AttachmentTextChunk }> => {
      const request = fileShareParamsSchema.parse(params)
      if (request.action === 'readSavedMedia') {
        if (!hostId || !isFocused()) {
          return {}
        }
        const { readSavedMedia } = await import('../downloads/saved-media')
        return { media: await readSavedMedia(hostId, request) }
      }
      if (hostId && 'target' in request && request.target) {
        const { downloadKey } = await import('../downloads/download-file')
        const { cancelDownload, downloadStatus } = await import('../downloads/downloads')
        const key = downloadKey(hostId, request.target)
        if (request.action === 'cancel') {
          cancelDownload(key)
          return {}
        }
        const sample = downloadStatus(key)
        if (!sample && Platform.OS === 'android') {
          const { savedDownload } = await import('../downloads/download-results')
          const saved = await savedDownload(
            hostId,
            key,
            'attachmentPath' in request.target
              ? request.target.attachmentPath
              : request.target.relativePath
          )
          if (saved.file) {
            return { progress: { bytes: 0, total: 0, state: 'done' } }
          }
        }
        return sample ? { progress: sample } : {}
      }
      if (request.action === 'progress') {
        if (queued) {
          const { downloadProgress } = await import('../downloads/downloads')
          const sample = downloadProgress(queued)
          return sample ? { progress: sample } : {}
        }
        return progress ? { progress } : {}
      }
      if (request.action === 'openSaved') {
        if (hostId) {
          const { downloadKey } = await import('../downloads/download-file')
          const { savedDownload } = await import('../downloads/download-results')
          const result = await savedDownload(
            hostId,
            downloadKey(hostId, request),
            'attachmentPath' in request ? request.attachmentPath : request.relativePath
          )
          if (
            result.status === 'missing' ||
            result.status === 'denied' ||
            result.status === 'unavailable'
          ) {
            throw new BridgeNativeVerbRefusedError(
              `native_file_${result.status}`,
              'Cannot read saved file'
            )
          }
          await openSaved(result.file, 'worktreeId' in request)
        } else {
          await openSaved(
            'attachmentPath' in request ? savedFiles.get(savedFileKey(request)) : undefined
          )
        }
        return {}
      }
      progress = undefined
      if (request.action === 'open') {
        if (hostId && ('attachmentPath' in request || request.save)) {
          const { enqueue } = await import('../downloads/downloads')
          if (!isFocused()) {
            throw new BridgeNativeVerbRefusedError('native_save_cancelled', 'Page inactive')
          }
          const job = enqueue(hostId, request)
          queued = job.key
          await job.promise
        } else {
          queued = undefined
          await handoff.open(request)
        }
      } else if (queued) {
        const { cancelDownload } = await import('../downloads/downloads')
        cancelDownload(queued)
      } else {
        handoff.cancel()
      }
      return {}
    },
    dispose: handoff.cancel
  }
}
