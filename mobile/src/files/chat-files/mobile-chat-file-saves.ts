// The one queue of chat files whose edits aren't in their chat yet. It outlives the page showing a file, and
// leaving, reconnecting and sending a message all empty it.
import {
  loadDocumentEditDraft,
  releaseDocumentEditDraft,
  saveDocumentEditDraft
} from '../../drafts/document-edit-draft-rows'
import { DRAFT_READ_RETRY_MS } from '../../drafts/durable-draft-rows'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  hostOffersChatFiles,
  listMobileChatFileVersions,
  mobileChatFileEraOf,
  saveMobileChatFile
} from './mobile-chat-file-client'
import {
  createMobileChatFileEditing,
  type MobileChatFileDraft,
  type MobileChatFileEditing
} from './mobile-chat-file-editing'
import { noteMobileChatFileVersions } from './mobile-chat-file-edits'

type OpenFile = {
  path: string
  editing: MobileChatFileEditing
  /** The pages showing it. */
  shown: number
  useClient: (client: RpcClient) => void
  dispose: () => void
}
const files = new Map<string, OpenFile>()
/** Whether each mounted chat mentions a file. */
const chats = new Map<string, (path: string) => boolean>()

/** Why a file isn't edited in place: its computer can't, it holds no original, or nobody could tell yet. */
export type MobileChatFileRefusal = 'host' | 'original' | 'unchecked'

/** Whether edits can go into the chat; only its computer's own word counts as a yes. */
export async function askMobileChatFile(
  client: RpcClient,
  path: string
): Promise<MobileChatFileRefusal | 'yes'> {
  try {
    if (!(await hostOffersChatFiles(client))) {
      return 'host'
    }
    const versions = await listMobileChatFileVersions(client, path)
    noteMobileChatFileVersions(path, versions)
    return versions.length === 0 ? 'original' : 'yes'
  } catch {
    return 'unchecked'
  }
}

/** The file's edits, still held from an earlier look at it. */
export function heldMobileChatFile(
  draftKey: string,
  client: RpcClient
): MobileChatFileEditing | null {
  const file = files.get(draftKey)
  if (!file) {
    return null
  }
  file.shown += 1
  file.useClient(client)
  return file.editing
}

export function openMobileChatFile({
  draftKey,
  path,
  client,
  hostText,
  draft
}: {
  draftKey: string
  path: string
  client: RpcClient
  /** Null where only this phone's edits could be read. */
  hostText: string | null
  draft: MobileChatFileDraft | null
}): MobileChatFileEditing {
  const held = heldMobileChatFile(draftKey, client)
  if (held) {
    return held
  }
  let current = client
  const editing = createMobileChatFileEditing({
    hostText,
    draft,
    era: () => mobileChatFileEraOf(path),
    connected: () => current.getState() === 'connected',
    keepDraft: (kept) => saveDocumentEditDraft(draftKey, kept && { ...kept, savedAt: Date.now() }),
    onSaved: () =>
      void listMobileChatFileVersions(current, path).then(
        (versions) => noteMobileChatFileVersions(path, versions),
        () => {}
      ),
    save: ({ content, base, attempt, overwrite, revive, aside }) =>
      saveMobileChatFile(current, {
        path,
        content: new TextEncoder().encode(content),
        ...(base ? { base: { signature: base } } : {}),
        attempt,
        ...(overwrite ? { overwrite } : {}),
        ...(revive ? { revive } : {}),
        ...(aside ? { aside } : {})
      })
  })
  const follow = (): (() => void) =>
    current.onStateChange((state) => {
      if (state === 'connected') {
        void editing.flush()
      }
    })
  let unfollow = follow()
  const stops = [
    onPageAppInactive(
      () => void editing.flush(),
      () => editing.read().unsaved
    ),
    editing.subscribe(() => dropIfDone(draftKey))
  ]
  files.set(draftKey, {
    path,
    editing,
    shown: 1,
    useClient: (next) => {
      if (next !== current) {
        unfollow()
        current = next
        unfollow = follow()
      }
    },
    dispose: () => {
      unfollow()
      stops.forEach((stop) => stop())
      editing.dispose()
    }
  })
  return editing
}

/** Opens the file once this phone's own draft of it has been read. One that can't be read now is asked
 *  for again: taken for none, the next edit would replace it. Returns its stop. */
export function openMobileChatFileWithDraft(
  draftKey: string,
  path: string,
  /** As it is when the draft is in; null `client` or nothing to show opens nothing. */
  live: () => { client: RpcClient | null; hostText: string | null; editable: boolean },
  onOpen: (editing: MobileChatFileEditing) => void
): () => void {
  let stopped = false
  let again: ReturnType<typeof setTimeout> | undefined
  const read = async (): Promise<void> => {
    const draft = await loadDocumentEditDraft(draftKey)
    if (stopped) {
      return
    }
    if (draft === undefined) {
      again = setTimeout(() => void read(), DRAFT_READ_RETRY_MS)
      return
    }
    const { client, hostText, editable } = live()
    // Edits held from before are shown even where no more can be made.
    if (client && (draft || (editable && hostText !== null))) {
      onOpen(openMobileChatFile({ draftKey, path, client, hostText, draft }))
    }
  }
  void read()
  return () => {
    stopped = true
    clearTimeout(again)
  }
}

/** The page showing it is gone; edits that aren't in the chat yet stay here until they are. */
export function closeMobileChatFile(draftKey: string): void {
  const file = files.get(draftKey)
  if (file) {
    file.shown -= 1
    void file.editing.flush().finally(() => dropIfDone(draftKey))
  }
}

function dropIfDone(draftKey: string): void {
  const file = files.get(draftKey)
  if (file && file.shown === 0 && !file.editing.read().unsaved) {
    files.delete(draftKey)
    file.dispose()
    releaseDocumentEditDraft(draftKey)
  }
}

/** Says which files a chat holds, for as long as it is on the page. */
export function noteMobileChatFilesOf(
  sessionId: string,
  mentions: (path: string) => boolean
): () => void {
  chats.set(sessionId, mentions)
  return () => {
    if (chats.get(sessionId) === mentions) {
      chats.delete(sessionId)
    }
  }
}

/** Saves the chat's own waiting files; null when there are none. Never waits for another chat's. */
export function flushMobileChatFilesOf(
  sessionId: string,
  client: RpcClient,
  maxMs = 2_000
): Promise<void> | null {
  const mentions = chats.get(sessionId)
  const waiting = [...files.values()].filter(
    ({ path, editing }) => editing.read().unsaved && mentions?.(path)
  )
  if (waiting.length === 0) {
    return null
  }
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, maxMs)
    void Promise.all(
      waiting.map((file) => {
        file.useClient(client)
        return file.editing.flush()
      })
    ).finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}
