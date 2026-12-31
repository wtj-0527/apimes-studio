import nodePath from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { copyNameCandidate } from '#shared/file-import/import-copy-name'
import type { ImportedFileVersion } from '#shared/file-import/filesystem-import-result'
import { filePreviewForPath } from '#shared/file-preview/file-preview-kind'
import { errnoCodeOrUnknown } from '#shared/errors/errno-code'
import { isENOENT } from '../../../filesystem/local-file-io/filesystem-path-containment'
import { copyLocalFileNoFollow } from '../imports/filesystem-import-local-tree-copy'
import { fileVersionOf, removeFileIfUnchanged } from './filesystem-download-promotion'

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

export type PlacedImage = { path: string; version: ImportedFileVersion }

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
  for (let copy = 0; copy < 1000; copy += 1) {
    const name = copy === 0 ? wanted : copyNameCandidate(wanted, copy)
    const path = nodePath.join(nodePath.dirname(destinationPath), name)
    if (path === destinationPath) {
      continue
    }
    const held = await fileAt(path)
    if (held === null) {
      try {
        const version = fileVersionOf(await copyLocalFileNoFollow(image, path))
        undoable.add(version.fileIds)
        created.push({ path, version })
        return name
      } catch (error) {
        // Another app took the name since the look above.
        if (errnoCodeOrUnknown(error) === 'EEXIST') {
          continue
        }
        throw error
      }
    }
    if (
      held !== 'other' &&
      held.size === source.size &&
      !undoable.has(held.fileIds) &&
      (await readFile(path)).equals(await readFile(image))
    ) {
      return name
    }
  }
  throw new Error(`Could not choose a unique name for '${wanted}'`)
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

/** Removes images an edit put beside a chat's original, while each is still the file it made. */
export async function removeChatOriginalImages(images: readonly PlacedImage[]): Promise<void> {
  for (const { path, version } of images) {
    const image = chatOriginalImagePath(path)
    if (image) {
      await removeFileIfUnchanged(image, version)
    }
  }
}
