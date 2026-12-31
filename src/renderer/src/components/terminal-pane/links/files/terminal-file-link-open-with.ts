import { askOpenWith, type OpenWithAnchor } from '@/store/plugins/file-editors/open-with-ask'
import { OPEN_WITH_DEFAULT_APP } from '#shared/plugins/contributions/plugin-file-open-choice'
import type { TerminalFileContext } from '../../host-files/terminal-file-path-mapping'
import type { ResolvedTerminalOpenState } from './terminal-file-open-deps'
import { downloadAndOpenRemoteTerminalFile } from './terminal-remote-file-download-open'

/** The editor for a linked file's tab; null when the user backed out, clicked elsewhere, or its default app opened it. */
export async function chooseLinkedFileEditor(link: {
  filePath: string
  fileContext: TerminalFileContext
  hostGrant: ResolvedTerminalOpenState['hostGrant']
  readOnlyTab: boolean
  /** Already picked in the link's own menu. */
  picked: string | undefined
  askAt: OpenWithAnchor
  isCurrentRequest: () => boolean
}): Promise<{ customEditor: string | undefined } | null> {
  const { filePath, hostGrant, isCurrentRequest } = link
  const readOnly = hostGrant?.readOnly === true || link.readOnlyTab
  const choice = link.picked ?? (await askOpenWith(filePath, readOnly, link.askAt))
  if (choice === null || !isCurrentRequest()) {
    return null
  }
  if (choice !== OPEN_WITH_DEFAULT_APP) {
    return { customEditor: choice }
  }
  const download = { ...(hostGrant ? { grant: hostGrant } : {}), isCurrent: isCurrentRequest }
  const opened = await downloadAndOpenRemoteTerminalFile(link.fileContext, filePath, download)
  return opened ? null : { customEditor: undefined }
}
