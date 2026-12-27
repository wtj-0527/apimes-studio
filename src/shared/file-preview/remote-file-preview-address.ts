import { remoteFilePath, type RemoteFileLocator } from '../file-access/remote-file-locator'
import { isChatAttachmentStorePath } from '../native-chat/attachments/native-chat-text-attachment-references'

type RemotePreviewHost = { environmentId: string; expectedEnvironmentPairingRevision?: number }

/** A workspace or granted file, read through the host's `files.*` methods. */
export type RemoteWorkspaceFilePreviewAddress = RemotePreviewHost & {
  /** Runtime worktree selector, e.g. 'id:wt-1'. */
  worktree: string
  attachmentPath?: never
} & RemoteFileLocator

/** A chat attachment in the host's own store, which belongs to no workspace. */
export type RemoteAttachmentPreviewAddress = RemotePreviewHost & {
  attachmentPath: string
  worktree?: never
  grantId?: never
}

/** A file on a paired runtime that the desktop streams to a viewer by byte range. */
export type RemoteFilePreviewAddress =
  | RemoteWorkspaceFilePreviewAddress
  | RemoteAttachmentPreviewAddress

/** The path that names the file's type. */
export function remotePreviewPath(address: RemoteFilePreviewAddress): string {
  return address.attachmentPath ?? remoteFilePath(address)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0')
}

const ABSOLUTE_PATH = /^([/\\]|[A-Za-z]:[/\\])/

function parseLocator(fields: ReadonlyMap<string, unknown>): RemoteFileLocator | null {
  const relativePath = fields.get('relativePath')
  const grantId = fields.get('grantId')
  const absolutePath = fields.get('absolutePath')
  if (grantId === undefined && absolutePath === undefined) {
    return nonEmptyString(relativePath) && !ABSOLUTE_PATH.test(relativePath)
      ? { relativePath }
      : null
  }
  return relativePath === undefined &&
    nonEmptyString(grantId) &&
    nonEmptyString(absolutePath) &&
    ABSOLUTE_PATH.test(absolutePath)
    ? { grantId, absolutePath }
    : null
}

/** The renderer sends this over IPC; containment stays with the host's `files.*` checks and grants. */
export function parseRemoteFilePreviewAddress(value: unknown): RemoteFilePreviewAddress | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const fields: ReadonlyMap<string, unknown> = new Map(Object.entries(value))
  const environmentId = fields.get('environmentId')
  const worktree = fields.get('worktree')
  const attachmentPath = fields.get('attachmentPath')
  const revision = fields.get('expectedEnvironmentPairingRevision')
  if (
    typeof environmentId !== 'string' ||
    !environmentId ||
    (revision !== undefined && !Number.isSafeInteger(revision))
  ) {
    return null
  }
  const host: RemotePreviewHost = {
    environmentId,
    ...(typeof revision === 'number' ? { expectedEnvironmentPairingRevision: revision } : {})
  }
  if (attachmentPath !== undefined) {
    return worktree === undefined &&
      nonEmptyString(attachmentPath) &&
      isChatAttachmentStorePath(attachmentPath)
      ? { ...host, attachmentPath }
      : null
  }
  const locator = parseLocator(fields)
  return locator && typeof worktree === 'string' && worktree
    ? { ...host, worktree, ...locator }
    : null
}
