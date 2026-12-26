import { useQueryClient } from '@tanstack/react-query'
import { usePageBridgeClient } from '../../transport/connection/client-context.web'
import { needsAttachmentSaveUpdate } from './attachment-share-compatibility'
import { useMemo } from 'react'
import { parseExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { translate } from '../../i18n/mobile-i18n'
import { hostOs } from '../host-os'
import {
  NativeVerbError,
  useNativeVerbs
} from '../../mobile-web-shell/bridge/native-capabilities/use-native-verbs'
import { useWorkspaceExecutionHost } from '../../navigation/workspace-execution-host'
import {
  FileShareCancelledError,
  FileShareRefusedError,
  type DownloadTarget,
  type FileSharer
} from './file-sharer-contract'

function openRefusalCopy(error: unknown): string {
  const reason = error instanceof NativeVerbError ? error.reason : null
  if (reason === 'native_open_no_app') {
    return translate('chat.botFile.noAppToOpen', 'No app can open this type of file')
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
          const chunk = await verbs.readSavedMedia({
            attachmentPath,
            executionHost,
            offset,
            length
          })
          if (chunk || hostOs() !== 'android') {
            return chunk
          }
        } catch (error) {
          if (!(error instanceof NativeVerbError && error.reason === 'native_verb_params')) {
            throw new FileShareRefusedError(openRefusalCopy(error))
          }
        }
        const saved = await verbs
          .fileShareProgress(paramsFor(attachmentPath))
          .catch(() => undefined)
        if (saved?.state === 'done') {
          throw new FileShareRefusedError(
            translate('chat.botFile.unavailable', 'Cannot read the saved file right now')
          )
        }
        return undefined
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
          await verbs.shareFile(params)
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
            }
    }
  }, [verbs, executionHost, client, queries])
}
