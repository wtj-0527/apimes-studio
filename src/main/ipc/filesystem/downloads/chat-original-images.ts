import { lstat, readFile, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { deconflictCopyName } from '#shared/file-import/import-copy-name'
import { filePreviewForPath } from '#shared/file-preview/file-preview-kind'
import { isENOENT } from '../../../filesystem/local-file-io/filesystem-path-containment'
import { copyLocalFileNoFollow } from '../imports/filesystem-import-local-tree-copy'

/** An image added beside a file kept with a chat message; nothing else in that store is touched. */
function isChatOriginalImage(path: string): boolean {
  return (
    isCommittedAgentSessionAttachmentPath(path) &&
    path === resolve(path) &&
    filePreviewForPath(path)?.kind === 'image'
  )
}

async function fileSize(path: string): Promise<number | null> {
  try {
    const entry = await lstat(path)
    return entry.isFile() ? entry.size : -1
  } catch (error) {
    if (isENOENT(error)) {
      return null
    }
    throw error
  }
}

async function holdsSameFile(path: string, size: number, source: string): Promise<boolean> {
  if ((await fileSize(path)) !== size) {
    return false
  }
  const [held, wanted] = await Promise.all([readFile(path), readFile(source)])
  return held.equals(wanted)
}

export type ImagesBesideCopy = {
  /** Each image's name beside the copy; one that was gone is left out. */
  names: Record<string, string>
  /** The files this wrote, which go again when the copy itself is not saved. */
  created: string[]
}

/** Puts a chat document's images beside its copy, never over another file. */
export async function placeImagesBesideCopy(
  images: readonly string[],
  destinationPath: string,
  created: string[]
): Promise<ImagesBesideCopy> {
  const directory = dirname(destinationPath)
  const names: Record<string, string> = {}
  for (const image of new Set(images)) {
    const size = isChatOriginalImage(image) ? await fileSize(image) : null
    if (size === null || size < 0) {
      continue
    }
    const isTaken = async (name: string): Promise<boolean> => {
      const path = join(directory, name)
      return (
        path === destinationPath ||
        ((await fileSize(path)) !== null && !(await holdsSameFile(path, size, image)))
      )
    }
    const name = await deconflictCopyName(basename(image), isTaken)
    const path = join(directory, name)
    if ((await fileSize(path)) === null) {
      await copyLocalFileNoFollow(image, path)
      created.push(path)
    }
    names[image] = name
  }
  return { names, created }
}

/** Removes images added beside a chat's original while editing it, once no draft shows them. */
export async function removeChatOriginalImages(
  originalPath: string,
  images: readonly string[]
): Promise<void> {
  if (!isCommittedAgentSessionAttachmentPath(originalPath)) {
    return
  }
  const original = resolve(originalPath)
  const added = images.filter(
    (image) =>
      isChatOriginalImage(image) && image !== original && dirname(image) === dirname(original)
  )
  if (added.length === 0) {
    return
  }
  // Why: an image the chat's own text shows was not added by an edit. Unread, nothing is removed.
  const text = await readFile(original, 'utf8')
  for (const image of added) {
    const name = basename(image)
    if (!text.includes(name) && !text.includes(encodeURIComponent(name))) {
      await rm(image, { force: true })
    }
  }
}
