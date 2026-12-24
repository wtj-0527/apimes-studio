import type { ConvertedImageDestination } from '../../../../shared/native-chat/input/composer/agent-inline-image-types'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { FilesystemHandlerContext } from '../filesystem-handler-context'
import { getAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { resolveLocalFileRequestPath } from '../access/local-file-access-resolution'
import { guardWslUncPathAccess } from '../../../wsl/filesystem/wsl-unc-access-gate'

export function registerChatImageHandlers(
  { store }: FilesystemHandlerContext,
  ipc: IpcHandleRegistrar
): void {
  ipc.handle('fs:storeCopiedChatImage', async (_event, path: string) =>
    guardWslUncPathAccess(path, async () => {
      const source = await resolveLocalFileRequestPath(path, { kind: 'user-file' }, store)
      const attachments = getAgentSessionAttachmentStore()
      if (!attachments) {
        throw new Error('Chat attachment store unavailable')
      }
      const { storeCopiedChatImage } =
        await import('../../../native-chat/agent-session-attachments/store-copied-chat-image')
      return storeCopiedChatImage(attachments, source)
    })
  )

  // A HEIC/TIFF attachment the renderer converted; main accepts only JPEG bytes under the agent cap.
  ipc.handle(
    'fs:saveConvertedImage',
    async (
      _event,
      args: { name: string; bytes: Uint8Array; destination: ConvertedImageDestination }
    ) => {
      const { saveConvertedAgentImage } =
        await import('../../../native-chat/image-conversion/converted-agent-image-save')
      return saveConvertedAgentImage(args)
    }
  )
  ipc.handle('fs:discardConvertedImages', async (_event, paths: unknown) => {
    const { discardConvertedAgentImages } =
      await import('../../../native-chat/image-conversion/converted-agent-image-save')
    return discardConvertedAgentImages(paths)
  })
}
