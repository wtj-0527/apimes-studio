import { realpath, type FileHandle } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { openAuthorizedDocPreviewTarget } from '../../../shared/document-preview/doc-preview-file-access'
import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'

/** Opens a chat's stored file. The file opened is the one checked: a link there may not lead out of its
 *  upload, to another chat's. The caller closes `handle` and reads through it. */
export async function openAttachmentFile(
  root: string,
  filePath: string
): Promise<{ handle: FileHandle; canonicalTarget: string; stats: Stats }> {
  const named = filePath.split(/[\\/]/).includes('..')
    ? null
    : parseAgentSessionAttachmentStorePath(root, filePath)
  if (!named) {
    throw new Error('Not a committed chat attachment')
  }
  const opened = await openAuthorizedDocPreviewTarget({
    boundaryPath: root,
    entryPath: filePath,
    targetPath: filePath,
    implicitRootPath: null,
    authorizedRootPaths: []
  })
  try {
    const found = parseAgentSessionAttachmentStorePath(await realpath(root), opened.canonicalTarget)
    if (found?.uploadId.toLowerCase() !== named.uploadId.toLowerCase()) {
      throw new Error('Not a committed chat attachment')
    }
    return opened
  } catch (error) {
    await opened.handle.close()
    throw error
  }
}
