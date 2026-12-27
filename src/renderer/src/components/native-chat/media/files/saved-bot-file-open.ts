import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { revealInFileManager } from '@/lib/files/os-open/reveal-in-file-manager'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { forgetSavedBotFile } from './bot-file-download-store'

/** A copy saved on this computer, whichever computer the chat's file came from. */
export type SavedBotFile = {
  path: string
  target: RuntimeClientTarget | null
  savedPath: string
}

/** Opens the saved copy in its default app; main reveals programs and archives instead of running them. */
export async function openSavedBotFile({ path, target, savedPath }: SavedBotFile): Promise<void> {
  const { shell } = window.api
  if (await shell.openFilePath(savedPath, LOCAL_EXECUTION_HOST_ID).catch(() => false)) {
    return
  }
  if (await shell.pathExists(savedPath).catch(() => true)) {
    toast.error(
      translate(
        'auto.components.editor.BinaryFileDefaultAppButton.openFailed',
        'No app on this computer opened this file.'
      )
    )
    return
  }
  forgetSavedBotFile(path, target, savedPath)
  toast.error(
    translate(
      'auto.lib.reveal.in.file.manager.notFound',
      'File not found. It may have been moved or deleted.'
    )
  )
}

export async function showSavedBotFileInFolder({
  path,
  target,
  savedPath
}: SavedBotFile): Promise<void> {
  try {
    if ((await revealInFileManager(savedPath, LOCAL_EXECUTION_HOST_ID)) === 'not-found') {
      forgetSavedBotFile(path, target, savedPath)
    }
  } catch {
    toast.error(
      translate('auto.lib.reveal.in.file.manager.launchFailed', 'Could not reveal the file.')
    )
  }
}
