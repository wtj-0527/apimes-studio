import type { FileHandle } from 'node:fs/promises'
import type { Store } from '../../persistence/loading-store/store'
import type { CommitMessageAgentEnvironmentResolvers } from '../../text-generation/execution/commit-message-agent-environment'
import type { DownloadDestinationVersion } from './downloads/filesystem-download-promotion'
import type { PlacedImage } from './downloads/chat-original-images'
import type { SenderScopedRequestCancellations } from '../renderer-requests/sender-scoped-request-cancellation'

export type DownloadSession = {
  destinationPath: string
  tempPath: string
  destinationVersion: DownloadDestinationVersion | null
  handle: FileHandle
  cleanupTimer: ReturnType<typeof setTimeout>
  disposeRendererLifetime: () => void
  /** Images written beside the destination; they go with a download that is not saved. */
  besideFiles?: PlacedImage[]
}

export type DownloadSessionContext = {
  downloadSessions: Map<string, DownloadSession>
  closeDownloadSession: (
    transferId: string,
    cleanupTemp: boolean
  ) => Promise<DownloadSession | null>
  /** Lets the saved copy be opened later from a Windows network share the user picked. */
  approvePickedPath?: (path: string) => Promise<void>
}

export type FilesystemHandlerContext = DownloadSessionContext & {
  store: Store
  /** Before a local file save: what records it once it lands (a bot's MEMORY.md); null for others. */
  beforeEditorSave?: (path: string) => Promise<((saved: string) => void) | null>
  /** Moves an authorized local path to the OS trash; Electron main uses `shell.trashItem`, backend uses `runtime-ipc.host`. */
  trashItem?: (path: string) => Promise<void>
  commitMessageAgentEnv?: CommitMessageAgentEnvironmentResolvers
  listFilesCancellations: SenderScopedRequestCancellations
  gitStatusCancellations: SenderScopedRequestCancellations
}

export async function cleanupDownloadSession({
  tempPath,
  besideFiles = []
}: Pick<DownloadSession, 'besideFiles'> & { tempPath: string | null }): Promise<void> {
  const { cleanupLocalTransferPath } = await import('./downloads/filesystem-download-promotion')
  await cleanupLocalTransferPath(tempPath)
  if (besideFiles.length > 0) {
    const { undoPlacedImages } = await import('./downloads/chat-original-images')
    await undoPlacedImages(besideFiles)
  }
}

export function createDownloadSessionContext(
  approvePickedPath?: DownloadSessionContext['approvePickedPath']
): DownloadSessionContext {
  const downloadSessions = new Map<string, DownloadSession>()

  const closeDownloadSession = async (
    transferId: string,
    cleanupTemp: boolean
  ): Promise<DownloadSession | null> => {
    const session = downloadSessions.get(transferId)
    if (!session) {
      return null
    }
    downloadSessions.delete(transferId)
    session.disposeRendererLifetime()
    clearTimeout(session.cleanupTimer)
    try {
      await session.handle.close()
    } catch (error) {
      // Why: close can report a lost write (e.g. EIO on network mounts); never promote that file.
      if (!cleanupTemp) {
        await cleanupDownloadSession(session)
        throw error
      }
    }
    if (cleanupTemp) {
      await cleanupDownloadSession(session)
    }
    return session
  }

  return { downloadSessions, closeDownloadSession, approvePickedPath }
}

export function createFilesystemHandlerContext(
  store: Store,
  commitMessageAgentEnv: CommitMessageAgentEnvironmentResolvers | undefined,
  listFilesCancellations: SenderScopedRequestCancellations,
  gitStatusCancellations: SenderScopedRequestCancellations
): FilesystemHandlerContext {
  return {
    store,
    commitMessageAgentEnv,
    ...createDownloadSessionContext(async (path) => {
      const { approvePickedUncPaths, createStoreShellCorePort } =
        await import('../shell/shell-core-port')
      await approvePickedUncPaths([path], createStoreShellCorePort(store))
    }),
    listFilesCancellations,
    gitStatusCancellations
  }
}
