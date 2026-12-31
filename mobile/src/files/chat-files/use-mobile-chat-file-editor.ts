import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { loadDocumentEditDraft } from '../../drafts/document-edit-draft-rows'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { MobileChatFileEditing } from './mobile-chat-file-editing'
import { useMobileChatFileEdit } from './mobile-chat-file-edits'
import {
  askMobileChatFile,
  type MobileChatFileRefusal,
  closeMobileChatFile,
  heldMobileChatFile,
  openMobileChatFile
} from './mobile-chat-file-saves'

const LEAVE_WAIT_MS = 2_000
const ASK_AGAIN_MS = 15_000
const nothing = (): null => null
const quiet = (): (() => void) => () => {}

/** Edits an open chat file and keeps it current. Null `editing` until the file, this phone's draft of
 *  it and the host's say are all in. */
export function useMobileChatFileEditor({
  client,
  connected,
  path,
  draftKey,
  hostText,
  unread,
  readOf,
  reload
}: {
  client: RpcClient | null
  connected: boolean
  path: string
  draftKey: string
  /** The chat's whole text as last read; null while unread, or too long to edit here. */
  hostText: string | null
  /** The file couldn't be read whole, so only edits this phone still holds can be shown. */
  unread: boolean
  /** New for every read, even one that found the same text. */
  readOf: unknown
  reload: () => void
}) {
  const [answer, setAnswer] = useState<{
    path: string
    says: MobileChatFileRefusal | 'yes'
  } | null>(null)
  const [asks, setAsks] = useState(0)
  const offered = answer?.path === path ? answer.says : null
  const [editing, setEditing] = useState<MobileChatFileEditing | null>(null)
  const live = useRef({ client, connected, hostText })
  useLayoutEffect(() => {
    live.current = { client, connected, hostText }
  })
  const seen = useRef(0)
  const savesAtReload = useRef(0)

  useEffect(() => {
    if (!client || !connected) {
      return
    }
    let current = true
    let again: ReturnType<typeof setTimeout> | undefined
    void askMobileChatFile(client, path).then((says) => {
      if (!current) {
        return
      }
      if (says === 'unchecked') {
        again = setTimeout(() => setAsks((count) => count + 1), ASK_AGAIN_MS)
      }
      // An earlier answer outlives one that didn't come; the host checks again at every save.
      setAnswer((known) => (says === 'unchecked' && known?.path === path ? known : { path, says }))
    })
    return () => {
      current = false
      clearTimeout(again)
    }
  }, [asks, client, connected, path])
  const askAgain = useCallback(() => setAsks((count) => count + 1), [])

  const editable = offered === 'yes'
  const ready = unread || (offered !== null && hostText !== null)
  useEffect(() => {
    if (!ready) {
      return
    }
    let current = true
    let opened = false
    const show = (found: MobileChatFileEditing): void => {
      opened = true
      // An earlier page's saves may be newer than what this one read.
      savesAtReload.current = found.saves() > 0 ? -1 : 0
      setEditing(found)
    }
    const { client: host } = live.current
    const held = host && heldMobileChatFile(draftKey, host)
    if (held) {
      show(held)
    } else {
      void loadDocumentEditDraft(draftKey).then((draft) => {
        const { hostText: text, client: now } = live.current
        // Edits held from before are shown even where no more can be made.
        if (current && now && (draft || (editable && text !== null))) {
          show(
            openMobileChatFile({
              draftKey,
              path,
              client: now,
              hostText: text,
              draft: draft ?? null
            })
          )
        }
      })
    }
    return () => {
      current = false
      setEditing(null)
      if (opened) {
        closeMobileChatFile(draftKey)
      }
    }
  }, [draftKey, editable, path, ready, unread])

  useEffect(() => {
    if (editing && connected) {
      void editing.flush()
    }
  }, [connected, editing])
  useEffect(() => {
    if (!editing || hostText === null) {
      return
    }
    if (editing.saves() === savesAtReload.current) {
      editing.hostChanged(hostText)
      return
    }
    // A save finished while this was being read, so it may be the text from before it.
    savesAtReload.current = editing.saves()
    reload()
  }, [editing, hostText, readOf, reload])

  const shown = useSyncExternalStore(
    editing?.subscribe ?? quiet,
    editing?.read ?? nothing,
    editing?.read ?? nothing
  )
  const newest = useMobileChatFileEdit(path)?.revision ?? 0
  const unsaved = shown?.unsaved === true
  useEffect(() => {
    if (editing && !unsaved && newest > Math.max(seen.current, editing.savedRevision())) {
      seen.current = newest
      savesAtReload.current = editing.saves()
      reload()
    }
  }, [editing, newest, reload, unsaved])

  useEffect(() => {
    // With the edits in the chat, the file may be there to read.
    if (unread && editing && !unsaved && editing.saves() > Math.max(0, savesAtReload.current)) {
      savesAtReload.current = editing.saves()
      reload()
    }
  }, [editing, reload, unread, unsaved])

  const leave = useCallback(async (): Promise<void> => {
    if (editing?.read().unsaved) {
      await Promise.race([
        editing.flush(),
        new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS))
      ])
    }
  }, [editing])
  return {
    refusal: editable ? null : offered,
    /** `editing` while more edits can be made. */
    editable: editable && !unread ? editing : null,
    askAgain,
    editing,
    shown,
    leave
  }
}
