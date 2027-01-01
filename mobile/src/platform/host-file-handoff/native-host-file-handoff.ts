import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { File as FsFile } from 'expo-file-system'
import { useFocusEffect, useNavigation } from 'expo-router'
import { safeStageBasename } from './safe-stage-basename'
import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import { attachmentBase64Ranges } from '../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import {
  createMobileChatAttachmentReader,
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR
} from '../../files/attachments/mobile-chat-attachment-read'
import { decodeCanonicalBase64Bytes } from '../../transport/encryption/base64-byte-codec'
import {
  downloadMobileFileMedia,
  MOBILE_MEDIA_MAX_BYTES,
  MobileMediaHostOutdatedError,
  MobileMediaTooLargeError,
  type MobileMediaSink,
  type MobileMediaStat
} from '../../files/media/mobile-file-media-download'
import {
  BridgeNativeVerbRefusedError,
  type BridgeNativeRefusalCode
} from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import { discardUnreturnedMediaFile, freshCacheFolder } from '../media-picking/native-media-device'
import type { ChatFileSource } from '../../mobile-web-shell/bridge/native-capabilities/bridge-file-share-verb'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { recomputeOn } from '../../hooks/recompute-on'
import { clientToken } from '../../transport/rpc/rpc-client-token'
import {
  clearCachedHandoff,
  findReusableCacheEntry,
  setCachedHandoff
} from './native-host-file-handoff-cache'

export type HostFileRequest =
  | {
      worktreeId: string
      relativePath: string
      executionHost?: `runtime:${string}`
      /** Keep the file, as a chat attachment's save does, rather than share it. */
      save?: true
    }
  | {
      attachmentPath: string
      executionHost?: `runtime:${string}`
      /** The version of a chat's file, once it was edited there. */
      revision?: number
      /** Where a tap on its download notification goes. */
      source?: ChatFileSource
    }

/** The host-side name of the requested file: its workspace path or its attachment store path. */
export function hostFileRequestPath(request: HostFileRequest): string {
  return 'attachmentPath' in request ? request.attachmentPath : request.relativePath
}

// A slow link can miss one range's deadline while still connected; ask again rather than drop the file.
const RANGE_ATTEMPTS = 3

function patientReader(read: AttachmentTextRead): AttachmentTextRead {
  return async (request, signal) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await read(request, signal)
      } catch (error) {
        if (attempt === RANGE_ATTEMPTS || signal?.aborted || !/timed? ?out/i.test(String(error))) {
          throw error
        }
      }
    }
  }
}

/** The phone could not keep the bytes; the connection and the computer are fine. */
export class PhoneWriteError extends Error {
  constructor(cause: unknown) {
    super(`phone write failed: ${String(cause)}`, { cause })
    this.name = 'PhoneWriteError'
  }
}

function writing<T>(write: () => T): T {
  try {
    return write()
  } catch (error) {
    throw new PhoneWriteError(error)
  }
}

/** Starts over once when the file changed midway, so two versions are never joined. */
async function restartIfChanged<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    // The host's refusal of a range from a changed attachment reads as "Unable to read".
    if (
      signal.aborted ||
      !/changed (while|during)|unable to read this attachment/i.test(String(error))
    ) {
      throw error
    }
    return read()
  }
}

// A chat attachment lives in the host's attachment store, read by range like the page's preview.
async function downloadChatAttachment(
  client: RpcClient,
  path: string,
  sink: MobileMediaSink,
  signal: AbortSignal,
  download: boolean,
  onProgress?: (bytes: number, total: number) => void
): Promise<string> {
  const read = patientReader(createMobileChatAttachmentReader(client))
  let written = 0
  for await (const range of attachmentBase64Ranges(
    (request) => read(download ? { ...request, download: true } : request, signal),
    path,
    MOBILE_MEDIA_MAX_BYTES,
    { download }
  )) {
    signal.throwIfAborted()
    const bytes = decodeCanonicalBase64Bytes(range.base64)
    if (!bytes || written + bytes.length !== range.offset) {
      throw new Error('the attachment reply was not base64')
    }
    await sink.append(bytes)
    written = range.offset
    onProgress?.(written, range.size)
  }
  return sink.finish()
}

function stagedFileIn(folder: string, basename: string): FsFile {
  return writing(() => new FsFile(freshCacheFolder(folder), basename))
}

function filePresentationUri(file: FsFile): string {
  return Platform.OS === 'android' ? file.contentUri : file.uri
}

function cacheFileSink(file: FsFile): MobileMediaSink {
  const handle = writing(() => {
    file.create({ overwrite: true })
    return file.open()
  })
  let closed = false
  const close = () => {
    if (!closed) {
      closed = true
      handle.close()
    }
  }
  return {
    // Synchronous: callers may not wait, and the bytes must land in order before the file closes.
    append: (bytes) => writing(() => handle.writeBytesSync(bytes)),
    finish: () => {
      close()
      return filePresentationUri(file)
    },
    dispose: () => {
      try {
        close()
      } finally {
        discardUnreturnedMediaFile(file)
      }
    }
  }
}

/**
 * Downloads one workspace file into the phone's cache, named as on the host, and hands it to a system
 * viewer or sheet. One at a time: a newer open or a cancel abandons the older download. Reopening or
 * sharing an unchanged file reuses the verified cached copy after confirming stat on the host.
 */
export function createNativeHostFileHandoff(options: {
  /** The cache folder, cleared on each download miss. */
  folder: string
  /** Names what failed in errors the shell logs; the page shows its own copy per code. */
  noun: string
  outdatedHostCode: BridgeNativeRefusalCode
  allowEmpty: boolean
  readClient: () => RpcClient | null
  isFocused: () => boolean
  holdDownload?: (signal: AbortSignal) => () => void
  beforeDownload?: (request: HostFileRequest) => Promise<void>
  onProgress?: (bytes: number, total: number) => void
  saveAttachment?: (uri: string, file: FsFile, request: HostFileRequest) => Promise<void>
  present: (uri: string, file: FsFile, request: HostFileRequest) => Promise<void>
}) {
  let current: AbortController | null = null
  const stopped = (signal?: AbortSignal) =>
    new Error(
      signal?.aborted
        ? `the ${options.noun} open was cancelled`
        : `the ${options.noun} page is not focused`
    )
  return {
    open: async (request: HostFileRequest): Promise<void> => {
      const { executionHost } = request
      if (!options.isFocused()) {
        throw stopped()
      }
      const client = options.readClient()
      if (!client) {
        throw new Error(`no desktop connection to download the ${options.noun} from`)
      }
      const basename = safeStageBasename(hostFileRequestPath(request))
      const token = clientToken(client)
      const generation = client.getGeneration?.()
      current?.abort()
      const controller = new AbortController()
      current = controller
      if (options.beforeDownload) {
        await options.beforeDownload(request)
        if (controller.signal.aborted || !options.isFocused()) {
          throw stopped(controller.signal)
        }
      }
      const scoped = executionHost ? scopeRpcClientToExecutionHost(client, executionHost) : client
      if ('attachmentPath' in request) {
        clearCachedHandoff(options.folder)
        const file = stagedFileIn(options.folder, basename)
        const release = options.holdDownload?.(controller.signal)
        const uri = await restartIfChanged(controller.signal, async () => {
          const sink = cacheFileSink(file)
          try {
            return await downloadChatAttachment(
              scoped,
              request.attachmentPath,
              sink,
              controller.signal,
              !!options.saveAttachment,
              options.onProgress
            )
          } catch (error) {
            sink.dispose()
            throw error
          }
        })
          .finally(() => release?.())
          .catch((error: unknown) => {
            throw error instanceof Error && error.message === TEXT_ATTACHMENT_HOST_UPDATE_ERROR
              ? new BridgeNativeVerbRefusedError(options.outdatedHostCode, error.message)
              : error
          })
        if (controller.signal.aborted || !options.isFocused()) {
          discardUnreturnedMediaFile(file)
          throw stopped(controller.signal)
        }
        await (options.saveAttachment ?? options.present)(uri, file, request)
        return
      }
      const { worktreeId, relativePath } = request
      const key = JSON.stringify([worktreeId, relativePath, executionHost ?? ''])
      let stagedFile: FsFile | null = null
      let newlyStagedStat: MobileMediaStat | null = null
      let release: (() => void) | undefined
      const download = () =>
        downloadMobileFileMedia(
          scoped,
          { worktreeId, relativePath },
          () => {
            clearCachedHandoff(options.folder)
            release?.()
            stagedFile = stagedFileIn(options.folder, basename)
            release = options.holdDownload?.(controller.signal)
            return cacheFileSink(stagedFile)
          },
          controller.signal,
          (bytes, total) => options.onProgress?.(bytes, total),
          {
            allowEmpty: options.allowEmpty,
            reuseCached: async (stat) => {
              const hit = findReusableCacheEntry(options.folder, token, generation, key, stat)
              if (!hit) {
                return null
              }
              if (hit.sameFolder) {
                stagedFile = hit.entry.file
                return hit.entry.uri
              }
              // Copy locally into this verb's own folder so viewers keep folder confinement and Share URIs survive preview eviction.
              clearCachedHandoff(options.folder)
              const destination = stagedFileIn(options.folder, basename)
              try {
                await hit.entry.file.copy(destination)
              } catch (error) {
                discardUnreturnedMediaFile(destination)
                // Re-download only when the source was evicted; surface destination errors (e.g. ENOSPC) directly.
                if (!hit.entry.file.exists) {
                  return null
                }
                throw error
              }
              if (controller.signal.aborted || !options.isFocused()) {
                discardUnreturnedMediaFile(destination)
                throw stopped(controller.signal)
              }
              stagedFile = destination
              newlyStagedStat = stat
              return filePresentationUri(destination)
            },
            onCompletedStat: (stat) => {
              newlyStagedStat = stat
            }
          }
        )
      const uri = await restartIfChanged(controller.signal, download)
        .finally(() => release?.())
        .catch((error: unknown) => {
          if (error instanceof MobileMediaHostOutdatedError) {
            throw new BridgeNativeVerbRefusedError(options.outdatedHostCode, error.message)
          }
          if (error instanceof MobileMediaTooLargeError) {
            throw new BridgeNativeVerbRefusedError('native_media_too_large', error.message)
          }
          throw error
        })
      // A page the user left or covered must not have a sheet pop up over whatever came next.
      if (controller.signal.aborted || !options.isFocused()) {
        if (stagedFile && newlyStagedStat !== null) {
          discardUnreturnedMediaFile(stagedFile)
        }
        throw stopped(controller.signal)
      }
      if (!stagedFile) {
        throw new Error(`the ${options.noun} could not be staged`)
      }
      if (newlyStagedStat) {
        setCachedHandoff(options.folder, {
          clientId: token,
          clientGeneration: generation,
          key,
          stat: newlyStagedStat,
          uri,
          file: stagedFile
        })
      }
      await (request.save && options.saveAttachment
        ? options.saveAttachment(uri, stagedFile, request)
        : options.present(uri, stagedFile, request))
    },
    cancel: () => current?.abort()
  }
}

function isAppForeground(): boolean {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive'
}

// A replaced, closed, covered or backgrounded shell must not have a viewer or sheet pop up over whatever screen comes next.
export function useNativeHostFileHandoff<Handoff extends { dispose: () => void }>(
  hostId: string,
  sessionId: string | null,
  create: (readClient: () => RpcClient | null, isFocused: () => boolean, hostId: string) => Handoff
): Handoff {
  const { client } = useHostClient(hostId)
  const navigation = useNavigation()
  const clientRef = useRef(client)
  useLayoutEffect(() => {
    clientRef.current = client
  }, [client])
  // `create` is module-level, so a new handoff comes only with a new page session.
  const handoff = useMemo(
    () =>
      recomputeOn([sessionId], () =>
        create(
          () => clientRef.current,
          () => navigation.isFocused() && isAppForeground(),
          hostId
        )
      ),
    [create, navigation, sessionId, hostId]
  )
  useFocusEffect(useCallback(() => () => handoff.dispose(), [handoff]))
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        handoff.dispose()
      }
    })
    return () => subscription.remove()
  }, [handoff])
  return handoff
}
