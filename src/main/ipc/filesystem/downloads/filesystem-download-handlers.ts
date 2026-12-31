import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import { randomUUID } from 'node:crypto'
import { open, writeFile } from 'node:fs/promises'
import { SshHostNotServedError } from '../../../providers/ssh-host-not-served-error'
import { downloadDialogPath, rememberDownloadFolder } from './last-download-folder'
import { translateMain } from '../../../i18n/main-i18n'
import { sanitizeLocalDownloadFilename } from './local-download-filename'
import { abortWhenRendererGone } from '../../renderer-requests/renderer-lifetime-abort'
import { cleanupDownloadSession, type DownloadSessionContext } from '../filesystem-handler-context'
import {
  keepPlacedImages,
  placeImagesBesideCopy,
  removeChatOriginalImages,
  type PlacedImage
} from './chat-original-images'
import { isChatAttachmentStoreFile } from '../../../native-chat/agent-session-attachments/chat-attachment-store-file'
import {
  cleanupLocalTransferPath,
  decodeDownloadedFileContent,
  DOWNLOAD_SESSION_TTL_MS,
  inspectDownloadDestination,
  promoteDownloadedFile,
  createSiblingTransferPath,
  type DownloadFileResult
} from './filesystem-download-promotion'

function validateRequiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label} is required`)
  }
  return value
}

function requestedPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((path) => typeof path === 'string') : []
}

export function registerFilesystemDownloadHandlers(
  context: DownloadSessionContext,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const { downloadSessions, closeDownloadSession } = context

  /** The path picked in the save dialog, or null when the user backs out. */
  async function pickDestination(
    sender: Electron.WebContents,
    suggestedName: string
  ): Promise<string | null> {
    const options = { defaultPath: await downloadDialogPath(suggestedName) }
    const parentWindow = sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender)
    const result = parentWindow
      ? await dialog.showSaveDialog(parentWindow, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) {
      return null
    }
    // Everyone in a chat reads its stored files, so nothing is saved over one.
    if (await isChatAttachmentStoreFile(result.filePath)) {
      throw new Error(
        translateMain(
          'native.dialog.chatAttachmentsFolder',
          'Choose a folder outside the chat attachments.'
        )
      )
    }
    await rememberDownloadFolder(result.filePath)
    await context.approvePickedPath?.(result.filePath).catch(() => {})
    return result.filePath
  }

  ipc.handle(
    'fs:downloadFile',
    async (_event, args: { filePath?: string; connectionId?: string }): Promise<never> => {
      validateRequiredString(args?.filePath, 'filePath')
      const connectionId = validateRequiredString(args?.connectionId, 'connectionId')
      throw new SshHostNotServedError(connectionId)
    }
  )

  ipc.handle(
    'fs:saveDownloadedFile',
    async (
      event,
      args: { suggestedName?: string; content?: string; encoding?: 'utf8' | 'base64' }
    ): Promise<DownloadFileResult> => {
      const suggestedName = sanitizeLocalDownloadFilename(
        validateRequiredString(args?.suggestedName, 'suggestedName')
      )
      if (typeof args?.content !== 'string') {
        throw new Error('content is required')
      }
      const content = args.content
      const encoding = args?.encoding === 'base64' ? 'base64' : 'utf8'
      const destinationPath = await pickDestination(event.sender, suggestedName)
      if (!destinationPath) {
        return { canceled: true }
      }

      const destinationVersion = await inspectDownloadDestination(destinationPath)
      const tempPath = createSiblingTransferPath(destinationPath, 'download')
      let promoted = false
      try {
        await writeFile(tempPath, decodeDownloadedFileContent(content, encoding))
        await promoteDownloadedFile(tempPath, destinationPath, destinationVersion)
        promoted = true
        return { canceled: false, destinationPath }
      } finally {
        if (!promoted) {
          await cleanupLocalTransferPath(tempPath)
        }
      }
    }
  )

  ipc.handle(
    'fs:startDownloadedFile',
    async (
      event,
      args: { suggestedName?: string; besideImages?: unknown }
    ): Promise<
      | { canceled: true }
      | {
          canceled: false
          transferId: string
          destinationPath: string
          besideNames?: Record<string, string>
        }
    > => {
      const suggestedName = sanitizeLocalDownloadFilename(
        validateRequiredString(args?.suggestedName, 'suggestedName')
      )
      if (event.sender.isDestroyed()) {
        return { canceled: true }
      }
      const lifetime = abortWhenRendererGone(event.sender)
      const transferId = randomUUID()
      const disposeRendererLifetime = (): void => {
        lifetime.signal.removeEventListener('abort', onRendererGone)
        lifetime.dispose()
      }
      const onRendererGone = (): void => {
        disposeRendererLifetime()
        void closeDownloadSession(transferId, true)
      }
      lifetime.signal.addEventListener('abort', onRendererGone, { once: true })
      let admitted = false
      let tempPath: string | null = null
      let handle: Awaited<ReturnType<typeof open>> | null = null
      const besideFiles: PlacedImage[] = []
      try {
        const destinationPath = await pickDestination(event.sender, suggestedName)
        if (lifetime.signal.aborted || !destinationPath) {
          return { canceled: true }
        }

        const destinationVersion = await inspectDownloadDestination(destinationPath)
        if (lifetime.signal.aborted) {
          return { canceled: true }
        }
        tempPath = createSiblingTransferPath(destinationPath, 'download')
        handle = await open(tempPath, 'wx')
        const images = requestedPaths(args?.besideImages)
        const besideNames =
          images.length > 0
            ? await placeImagesBesideCopy(images, destinationPath, besideFiles)
            : undefined
        if (lifetime.signal.aborted) {
          return { canceled: true }
        }
        const cleanupTimer = setTimeout(() => {
          void closeDownloadSession(transferId, true)
        }, DOWNLOAD_SESSION_TTL_MS)
        if (typeof cleanupTimer.unref === 'function') {
          cleanupTimer.unref()
        }
        downloadSessions.set(transferId, {
          destinationPath,
          tempPath,
          destinationVersion,
          handle,
          cleanupTimer,
          disposeRendererLifetime,
          besideFiles
        })
        admitted = true
        return {
          canceled: false,
          transferId,
          destinationPath,
          ...(besideNames ? { besideNames } : {})
        }
      } finally {
        if (!admitted) {
          disposeRendererLifetime()
          await handle?.close().catch(() => {})
          await cleanupDownloadSession({ tempPath, besideFiles })
        }
      }
    }
  )

  ipc.handle(
    'fs:appendDownloadedFileChunk',
    async (
      _event,
      args: { transferId?: string; contentBase64?: string }
    ): Promise<{ ok: true }> => {
      const transferId = validateRequiredString(args?.transferId, 'transferId')
      const contentBase64 = validateRequiredString(args?.contentBase64, 'contentBase64')
      const session = downloadSessions.get(transferId)
      if (!session) {
        throw new Error('Download session not found')
      }
      await session.handle.writeFile(Buffer.from(contentBase64, 'base64'))
      session.cleanupTimer.refresh()
      return { ok: true }
    }
  )

  ipc.handle(
    'fs:finishDownloadedFile',
    async (
      _event,
      args: { transferId?: string }
    ): Promise<{ canceled: false; destinationPath: string }> => {
      const transferId = validateRequiredString(args?.transferId, 'transferId')
      const session = await closeDownloadSession(transferId, false)
      if (!session) {
        throw new Error('Download session not found')
      }
      let promoted = false
      try {
        await promoteDownloadedFile(
          session.tempPath,
          session.destinationPath,
          session.destinationVersion
        )
        promoted = true
        keepPlacedImages(session.besideFiles ?? [])
        return { canceled: false, destinationPath: session.destinationPath }
      } finally {
        if (!promoted) {
          await cleanupDownloadSession(session)
        }
      }
    }
  )

  ipc.handle(
    'fs:cancelDownloadedFile',
    async (_event, args: { transferId?: string }): Promise<{ ok: true }> => {
      const transferId = validateRequiredString(args?.transferId, 'transferId')
      await closeDownloadSession(transferId, true)
      return { ok: true }
    }
  )

  ipc.handle(
    'fs:removeChatOriginalImages',
    async (_event, args: { images?: PlacedImage[] }): Promise<void> => {
      // Another window's drafts can't be seen from the one asking.
      if (BrowserWindow.getAllWindows().length <= 1) {
        await removeChatOriginalImages(args?.images ?? [])
      }
    }
  )

  ipc.handle(
    'fs:isChatAttachmentStoreFile',
    (_event, args: { filePath?: string }): Promise<boolean> =>
      isChatAttachmentStoreFile(validateRequiredString(args?.filePath, 'filePath'))
  )
}
