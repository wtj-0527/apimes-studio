// The newest edit of each chat file this page knows of. Cards, previews and saved copies follow its revision.
import { useCallback, useSyncExternalStore } from 'react'
import type {
  ChatFileEdit,
  ChatFileVersion
} from '../../../../src/shared/chat-files/chat-file-edit'
import { chatFileBaseName } from '../../../../src/shared/native-chat/attachments/chat-file-name'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'

const latest = new Map<string, ChatFileEdit>()
const listeners = createListenerSet()

export function noteMobileChatFileEdits(edits: readonly ChatFileEdit[]): void {
  let changed = false
  for (const edit of edits) {
    const known = latest.get(edit.path)
    // The same revision again can carry a better name for who wrote it, or a later time.
    if (
      !known ||
      edit.revision > known.revision ||
      (edit.revision === known.revision && edit.at > known.at)
    ) {
      latest.set(edit.path, edit)
      changed = true
    }
  }
  if (changed) {
    listeners.notify()
  }
}

/** What a list of its versions, newest first, says of the file now. */
export function noteMobileChatFileVersions(
  path: string,
  [newest]: readonly ChatFileVersion[]
): void {
  if (newest?.current && newest.revision > 0) {
    const { revision, at, by } = newest
    noteMobileChatFileEdits([{ path, name: chatFileBaseName(path), revision, at, by }])
  }
}

export function useMobileChatFileEdit(path: string): ChatFileEdit | undefined {
  const read = useCallback(() => latest.get(path), [path])
  return useSyncExternalStore(listeners.subscribe, read, read)
}

/** 0 for a file as it was sent. */
export function mobileChatFileRevision(path: string): number {
  return latest.get(path)?.revision ?? 0
}

/** A cache's key for the file as it is now: anything kept under an older one is another version. */
export function mobileChatFileKey(path: string, revision = mobileChatFileRevision(path)): string {
  return revision > 0 ? `${path}\0${revision}` : path
}
