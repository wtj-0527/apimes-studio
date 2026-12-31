import { realpath } from 'node:fs/promises'
import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'

/** The real file at a stored path; null when a link there leads out of its upload, to another chat's. */
export async function realAttachmentFile(root: string, filePath: string): Promise<string | null> {
  const [realRoot, real] = await Promise.all([realpath(root), realpath(filePath)])
  const named = parseAgentSessionAttachmentStorePath(root, filePath)
  const found = parseAgentSessionAttachmentStorePath(realRoot, real)
  return named && found?.uploadId.toLowerCase() === named.uploadId.toLowerCase() ? real : null
}
