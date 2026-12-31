import { getMediaLibraryPermissionsAsync, PermissionStatus } from 'expo-image-picker'
import { useMemo } from 'react'
import { Platform } from 'react-native'
import {
  saveImageToPhotos,
  shareFile,
  openSavedFolder,
  openSavedFile,
  canOpenFolders,
  type SavedFolderSource
} from '../../../modules/apimes-mobile-web-shell/src/index'
import {
  filePreviewExtension,
  filePreviewForPath
} from '../../../../src/shared/file-preview/file-preview-kind'
import { mobileFileMediaMime } from '../../files/media/mobile-file-media'
import { fileShareParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import { videoSaveParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-video-save-verb'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { createNativeHostFileHandoff } from '../host-file-handoff/native-host-file-handoff'
import type { AttachmentTextChunk } from '../../../../src/shared/attachment-text/attachment-text-source'
import type { FileProgress } from './file-sharer-contract'
import { launchFailureType, traceSavedFile } from '../../diagnostics/transfer-failures'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { createDownloadScreenLock } from './download-screen-lock'
import { downloadFolderLabels, isAndroidPackage } from './download-folder-labels'
import { showUnopenedFolder } from './unopened-folder'
import { saveAndroidAttachment, type SavedAndroidAttachment } from './save-android-attachment'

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
  folderOnly = false,
  source: SavedFolderSource = 'chat'
): Promise<void> {
  if (!saved) {
    traceSavedFile('unrecorded')
    throw new BridgeNativeVerbRefusedError('native_file_not_saved', 'this file was not saved here')
  }
  if (folderOnly || isAndroidPackage(saved)) {
    const { opened, ...found } = await openSavedFolder(
      saved.uri,
      saved.folderUri ?? null,
      downloadFolderLabels(),
      source
    )
    if (!opened) {
      showUnopenedFolder({ uri: saved.uri, name: saved.name, mime: saved.mime, ...found })
    }
    return
  }
  try {
    await openSavedFile(saved.uri, saved.name, saved.mime)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'native_open_no_app') {
      traceSavedFile('no_handler')
    } else {
      traceSavedFile('launch', launchFailureType(error))
    }
    throw error
  }
}

// Types the preview and media tables lack.
const OTHER_SHARED_FILE_MIME_TYPES: Readonly<Record<string, string>> = {
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff'
}

// Expo's file.type is empty on Android when the name has spaces or non-ASCII characters.
function sharedFileMimeType(file: { type: string; name: string }): string {
  return (
    file.type ||
    filePreviewForPath(file.name)?.mimeType ||
    mobileFileMediaMime(file.name) ||
    OTHER_SHARED_FILE_MIME_TYPES[filePreviewExtension(file.name)] ||
    UNKNOWN_FILE_MIME
  )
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
    present: (uri, file) => shareFile(uri, sharedFileMimeType(file))
  })
  return {
    serve: async (
      params: unknown
    ): Promise<{
      progress?: FileProgress
      media?: AttachmentTextChunk
      opensFolders?: boolean
    }> => {
      const request = fileShareParamsSchema.parse(params)
      if (request.action === 'folderSupport') {
        return Platform.OS === 'android' ? { opensFolders: await canOpenFolders() } : {}
      }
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
          const { locateDownload } = await import('../downloads/locate-download')
          const saved = await locateDownload(hostId, request.target, readClient())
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
          const { locateDownload } = await import('../downloads/locate-download')
          const result = await locateDownload(hostId, request, readClient())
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
          const inWorkspace = 'worktreeId' in request
          await openSaved(
            result.file,
            inWorkspace || request.folder,
            inWorkspace ? 'files' : 'chat'
          )
        } else {
          await openSaved(
            'attachmentPath' in request ? savedFiles.get(savedFileKey(request)) : undefined,
            'folder' in request && request.folder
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

// iOS asks for add-only access. From Android 10 the gallery takes a video without storage access, which Orca does not ask for.
function phoneSavesVideos(): boolean {
  return Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 29)
}

// Only reads the setting: asking here would make the app inactive, which cancels the save.
async function refuseDeniedPhotosAccess(): Promise<void> {
  const { status } = await getMediaLibraryPermissionsAsync(true)
  if (status === PermissionStatus.DENIED) {
    throw new BridgeNativeVerbRefusedError(
      'native_image_permission_denied',
      'APIMes Studio is not allowed to add to Photos'
    )
  }
}

type ShellGrants = {
  readonly routeGrants: readonly string[]
  readonly pageRouteGrants: readonly { pathname: string; grants: readonly string[] }[]
}

/** Drops Save where the phone lacks it. Both lists change together: a page hands a route to the shell when it lacks any grant listed for it. */
export function withSupportedVideoSave(grants: ShellGrants): ShellGrants {
  if (phoneSavesVideos()) {
    return grants
  }
  const supported = (names: readonly string[]) =>
    names.filter((name) => name !== 'native.video.save')
  return {
    routeGrants: supported(grants.routeGrants),
    pageRouteGrants: grants.pageRouteGrants.map((route) => ({
      ...route,
      grants: supported(route.grants)
    }))
  }
}

export function useSupportedVideoSave({ routeGrants, pageRouteGrants }: ShellGrants): ShellGrants {
  return useMemo(
    () => withSupportedVideoSave({ routeGrants, pageRouteGrants }),
    [routeGrants, pageRouteGrants]
  )
}

// Held app-wide until a save settles: cancelling cannot stop its copy, and another save would clear its staged file or add a duplicate.
let savingVideo = false

// Serves native.video.save: copies a workspace video into the phone's gallery.
export function createNativeVideoSaver(
  readClient: () => RpcClient | null,
  isFocused: () => boolean
) {
  const handoff = createNativeHostFileHandoff({
    folder: 'apimes-studio-video-save',
    noun: 'video',
    outdatedHostCode: 'native_file_host_outdated',
    allowEmpty: false,
    readClient,
    isFocused,
    beforeDownload: Platform.OS === 'ios' ? refuseDeniedPhotosAccess : undefined,
    // The image save's native code picks the video gallery from the type.
    present: (uri, file) => saveImageToPhotos(uri, mobileFileMediaMime(file.name) ?? file.type)
  })
  return {
    serve: async (params: unknown): Promise<Record<string, never>> => {
      const request = videoSaveParamsSchema.parse(params)
      if (request.action === 'cancel') {
        handoff.cancel()
        return {}
      }
      if (!phoneSavesVideos()) {
        throw new BridgeNativeVerbRefusedError(
          'native_verb_ungranted',
          'this phone cannot save videos'
        )
      }
      if (savingVideo) {
        throw new BridgeNativeVerbRefusedError(
          'native_verb_failed',
          'another video is still being saved'
        )
      }
      savingVideo = true
      try {
        await handoff.open(request)
      } finally {
        savingVideo = false
      }
      return {}
    },
    dispose: handoff.cancel
  }
}
