import { useMemo } from 'react'
import { parseExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { translate } from '../../i18n/mobile-i18n'
import {
  NativeVerbError,
  useNativeVerbs
} from '../../mobile-web-shell/bridge/native-capabilities/use-native-verbs'
import { useWorkspaceExecutionHost } from '../../navigation/workspace-execution-host'
import { isRpcDeliveryUnknown } from '../../transport/rpc/rpc-delivery-ambiguity'
import {
  FileShareRefusedError,
  type FileSharer,
  FileShareCancelledError,
  type DownloadTarget
} from './file-sharer-contract'
import { useQueryClient } from '@tanstack/react-query'
import { usePageBridgeClient } from '../../transport/connection/client-context.web'
import { needsAttachmentSaveUpdate } from './attachment-share-compatibility'
import { hostOs } from '../host-os'
import { chatFileSource } from '../../files/attachments/chat-file-source'

function openRefusalCopy(error: unknown): string {
  const reason = error instanceof NativeVerbError ? error.reason : null
  if (reason === 'native_open_no_app') {
    return translate('chat.botFile.noAppToOpen', 'No app on this phone can open this type of file')
  }
  if (reason === 'native_file_not_saved') {
    return translate('chat.botFile.noRecord', 'No saved file record on this phone')
  }
  if (reason === 'native_file_denied') {
    return translate('chat.botFile.denied', 'Access to the saved file was denied')
  }
  if (reason === 'native_file_unavailable') {
    return translate('chat.botFile.unavailable', 'Cannot read the saved file right now')
  }
  if (reason === 'native_file_missing') {
    return translate('chat.botFile.openNeedsDownload', 'Download it again to open it')
  }
  // An older shell refuses the open as unknown params.
  if (reason === 'native_verb_params') {
    return translate('chat.botFile.openNeedsUpdate', 'Update the app to open files')
  }
  return translate('chat.botFile.openFailed', "Couldn't open the file")
}

const unsupportedStatus = new WeakSet<object>()

// Names the refusals retrying cannot fix; anything else stays as it came.
function withRefusalCopy(error: unknown, tooLarge: string, hostOutdated: string): unknown {
  const reason = error instanceof NativeVerbError ? error.reason : null
  return reason === 'native_media_too_large'
    ? new FileShareRefusedError(tooLarge)
    : reason === 'native_file_host_outdated'
      ? new FileShareRefusedError(hostOutdated)
      : error
}

// Older shells lack the verb, so callers get null and offer no Share.
export function useFileSharer(): FileSharer | null {
  const verbs = useNativeVerbs()
  const client = usePageBridgeClient()
  const queries = useQueryClient()
  const server = parseExecutionHostId(useWorkspaceExecutionHost())
  const executionHost = server?.kind === 'runtime' ? server.id : undefined
  return useMemo(() => {
    if (!verbs.canShareFiles) {
      return null
    }
    const host = executionHost ? { executionHost } : {}
    function paramsFor(target?: DownloadTarget) {
      if (!target) {
        return undefined
      }
      return {
        ...(typeof target === 'string'
          ? { attachmentPath: target }
          : { ...target, save: true as const }),
        executionHost
      }
    }
    function statusKey(target: Exclude<DownloadTarget, string>) {
      return [
        'workspace-download',
        client.getShellSession()?.host?.id,
        executionHost,
        target.worktreeId,
        target.relativePath
      ]
    }
    return {
      readSavedMedia: async (attachmentPath, offset, length) => {
        try {
          return await verbs.readSavedMedia({
            attachmentPath,
            executionHost,
            offset,
            length
          })
        } catch (error) {
          if (error instanceof NativeVerbError && error.reason === 'native_verb_params') {
            return undefined
          }
          throw new FileShareRefusedError(openRefusalCopy(error))
        }
      },
      status: async (target) => {
        if (typeof target === 'string') {
          return verbs.fileShareProgress(paramsFor(target))
        }
        if (unsupportedStatus.has(client)) {
          return undefined
        }
        const sample = await queries.fetchQuery({
          queryKey: statusKey(target),
          queryFn: async () => {
            try {
              return (await verbs.fileShareProgress(paramsFor(target))) ?? null
            } catch (error) {
              if (
                error instanceof NativeVerbError &&
                (error.reason === 'native_verb_params' || error.reason === 'native_verb_unknown')
              ) {
                unsupportedStatus.add(client)
                return null
              }
              throw error
            }
          },
          staleTime: (query) => (query.state.data ? 1000 : 30000),
          gcTime: 30000,
          retry: false
        })
        return sample ?? undefined
      },
      progress: (target) =>
        verbs.fileShareProgress(paramsFor(target)).catch(() => verbs.fileShareProgress()),
      share: async (file) => {
        if ('worktreeId' in file && file.save) {
          queries.removeQueries({ queryKey: statusKey(file), exact: true })
        }
        const params = {
          ...file,
          ...(executionHost ? { executionHost } : {})
        }
        try {
          const source =
            hostOs() === 'android' && 'attachmentPath' in file
              ? chatFileSource(file.attachmentPath)
              : undefined
          await verbs.shareFile(source ? { ...params, source } : params).catch((error: unknown) => {
            // An older shell refuses the source; the file downloads the same without it.
            if (
              !source ||
              !(error instanceof NativeVerbError) ||
              error.reason !== 'native_verb_params'
            ) {
              throw error
            }
            return verbs.shareFile(params)
          })
        } catch (error) {
          if (error instanceof NativeVerbError && error.reason === 'native_save_cancelled') {
            throw new FileShareCancelledError()
          }
          if (
            error instanceof NativeVerbError &&
            needsAttachmentSaveUpdate(error.reason, { action: 'open', ...params })
          ) {
            throw new FileShareRefusedError(
              translate(
                'chat.attachmentPreview.saveNeedsUpdate',
                'Update the mobile app to save attachments, then reopen this file.'
              )
            )
          }
          if (error instanceof NativeVerbError && error.reason === 'native_media_too_large') {
            throw new FileShareRefusedError(
              'attachmentPath' in file || file.save
                ? translate('downloads.limit', 'This file exceeds the download limit.')
                : translate(
                    'files.fileExplorerRowActions.shareTooLarge',
                    'Files larger than 256 MB can’t be shared from the phone'
                  )
            )
          }
          if (error instanceof NativeVerbError && error.reason === 'native_file_host_outdated') {
            throw new FileShareRefusedError(
              translate(
                'files.fileExplorerRowActions.shareHostOutdated',
                'Update APIMes where this workspace runs to share files'
              )
            )
          }
          throw error
        }
      },
      cancel: (target) => {
        if (target && typeof target !== 'string') {
          queries.removeQueries({ queryKey: statusKey(target), exact: true })
        }
        void verbs
          .cancelFileShare(paramsFor(target))
          .catch((error: unknown) => {
            if (error instanceof NativeVerbError && error.reason === 'native_verb_params') {
              return verbs.cancelFileShare()
            }
          })
          .catch(() => {})
      },
      onReconnect: (listener) =>
        client.onStateChange((state) => {
          if (state === 'connected') {
            listener()
          }
        }),
      opensFolders: hostOs() === 'android' ? verbs.opensFolders : undefined,
      // Saves land in a folder on Android; iOS hands the file to the share sheet instead.
      open:
        hostOs() !== 'android'
          ? undefined
          : async (file) => {
              try {
                await verbs.openSavedFile({
                  ...file,
                  ...(executionHost ? { executionHost } : {})
                })
              } catch (error) {
                if ('worktreeId' in file) {
                  queries.removeQueries({ queryKey: statusKey(file), exact: true })
                }
                throw new FileShareRefusedError(
                  openRefusalCopy(error),
                  error instanceof NativeVerbError &&
                    (error.reason === 'native_file_missing' ||
                      error.reason === 'native_file_not_saved')
                )
              }
            },
      saveVideo: verbs.canSaveVideos
        ? async (file) => {
            try {
              await verbs.saveVideo({ ...file, ...host })
            } catch (error) {
              // The copy may still reach the gallery, so an offered Retry could add a duplicate.
              if (isRpcDeliveryUnknown(error)) {
                throw new FileShareRefusedError(
                  translate(
                    'files.filePreviewShare.videoSaveUnconfirmed',
                    'Couldn’t confirm the save. Check your gallery before saving again.'
                  )
                )
              }
              if (
                error instanceof NativeVerbError &&
                error.reason === 'native_image_permission_denied'
              ) {
                throw new FileShareRefusedError(
                  translate(
                    'chat.nativeChatImageViewer.photosAccessDenied',
                    'Allow APIMes to add photos in Settings'
                  )
                )
              }
              throw withRefusalCopy(
                error,
                translate(
                  'files.filePreviewShare.videoTooLarge',
                  'Videos over 256 MB can’t be saved to the phone'
                ),
                translate(
                  'files.filePreviewShare.videoHostOutdated',
                  'Update Orca where this workspace runs to save videos'
                )
              )
            }
          }
        : null,
      cancelVideoSave: () => {
        void verbs.cancelVideoSave().catch(() => {})
      }
    }
  }, [verbs, executionHost, client, queries])
}
