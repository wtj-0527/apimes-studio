import nodePath from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { copyNameCandidate } from '#shared/file-import/import-copy-name'
import { filePreviewForPath } from '#shared/file-preview/file-preview-kind'
import { isENOENT } from '../../../filesystem/local-file-io/filesystem-path-containment'
import { copyLocalFileNoFollow } from '../imports/filesystem-import-local-tree-copy'
import {
  createSiblingTransferPath,
  fileVersionOf,
  promoteDownloadedFileWithoutOverwrite,
  removeFileIfUnchanged,
  type DownloadDestinationVersion
} from './filesystem-download-promotion'

/**
 * This host's path of an image beside a file kept with a chat message, or null for anything else.
 * Pages name Windows files with forward slashes.
 */
export function chatOriginalImagePath(
  requested: string,
  path: Pick<typeof nodePath, 'isAbsolute' | 'resolve'> = nodePath
): string | null {
  const image = path.isAbsolute(requested) ? path.resolve(requested) : null
  return image &&
    isCommittedAgentSessionAttachmentPath(image) &&
    filePreviewForPath(image)?.kind === 'image'
    ? image
    : null
}

async function fileAt(path: string): Promise<{ size: bigint; fileIds: string } | 'other' | null> {
  try {
    const entry = await lstat(path, { bigint: true })
    return entry.isFile() ? { size: entry.size, fileIds: fileVersionOf(entry).fileIds } : 'other'
  } catch (error) {
    if (isENOENT(error)) {
      return null
    }
    throw error
  }
}

export type PlacedImage = { path: string; version: DownloadDestinationVersion }

/** Files written by saves that may still be undone, so no other save may rely on them. */
const undoable = new Set<string>()
let placing: Promise<unknown> = Promise.resolve()

async function placeImage(
  image: string,
  destinationPath: string,
  created: PlacedImage[]
): Promise<string | null> {
  const source = await fileAt(image)
  if (source === null || source === 'other') {
    return null
  }
  const wanted = nodePath.basename(image)
  let copy = 0
  const nextPath = (): string => {
    while (copy < 1000) {
      const name = copy === 0 ? wanted : copyNameCandidate(wanted, copy)
      const path = nodePath.join(nodePath.dirname(destinationPath), name)
      copy += 1
      if (path !== destinationPath) {
        return path
      }
    }
    throw new Error(`Could not choose a unique name for '${wanted}'`)
  }
  let path = nextPath()
  for (let held = await fileAt(path); held !== null; held = await fileAt(path)) {
    if (
      held !== 'other' &&
      held.size === source.size &&
      !undoable.has(held.fileIds) &&
      (await readFile(path)).equals(await readFile(image))
    ) {
      return nodePath.basename(path)
    }
    path = nextPath()
  }
  // Written under a name only this save uses, so a failed copy never removes another app's file.
  const tempPath = createSiblingTransferPath(destinationPath, 'image')
  const staged = await copyLocalFileNoFollow(image, tempPath)
  try {
    if ((await lstat(tempPath, { bigint: true })).size !== source.size) {
      throw new Error(`Could not copy all of '${wanted}'`)
    }
    const placed = await promoteDownloadedFileWithoutOverwrite(
      tempPath,
      path,
      async () => nextPath(),
      undefined,
      staged
    )
    undoable.add(placed.version.fileIds)
    created.push(placed)
    return nodePath.basename(placed.path)
  } catch (error) {
    await removeFileIfUnchanged(tempPath, staged)
    throw error
  }
}

/**
 * Puts a chat document's images beside its copy, never over another file, and returns each one's
 * name there; an image that was gone has none. `created` lists what this wrote, even when it fails.
 */
export function placeImagesBesideCopy(
  images: readonly string[],
  destinationPath: string,
  created: PlacedImage[]
): Promise<Record<string, string>> {
  // Why one save at a time: a file another save is still writing isn't known as undoable yet.
  const placed = placing.then(async () => {
    const names: Record<string, string> = {}
    for (const requested of new Set(images)) {
      const image = chatOriginalImagePath(requested)
      const name = image && (await placeImage(image, destinationPath, created))
      if (name) {
        names[requested] = name
      }
    }
    return names
  })
  placing = placed.catch(() => {})
  return placed
}

/** The copy was saved: its images stay, and later saves may use them too. */
export function keepPlacedImages(images: readonly PlacedImage[]): void {
  images.forEach(({ version }) => undoable.delete(version.fileIds))
}

/** The copy was not saved: its images go, except one the user has changed or replaced since. */
export async function undoPlacedImages(images: readonly PlacedImage[]): Promise<void> {
  await Promise.all(images.map(({ path, version }) => removeFileIfUnchanged(path, version)))
  keepPlacedImages(images)
}
