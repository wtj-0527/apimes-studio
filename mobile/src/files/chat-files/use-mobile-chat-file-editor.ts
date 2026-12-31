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
import { hostOffersChatFiles, listMobileChatFileVersions } from './mobile-chat-file-client'
import type { MobileChatFileEditing } from './mobile-chat-file-editing'
import { noteMobileChatFileVersions, useMobileChatFileEdit } from './mobile-chat-file-edits'
import {
  closeMobileChatFile,
  heldMobileChatFile,
  openMobileChatFile
} from './mobile-chat-file-saves'

const LEAVE_WAIT_MS = 2_000
const nothing = (): null => null
const quiet = (): (() => void) => () => {}

/** Why a file isn't edited in place: its computer can't, or its original couldn't be kept. */
export type MobileChatFileRefusal = 'host' | 'original'

/** Edits an open chat file and keeps it current. Null `editing` until the file, this phone's draft of
 *  it and the host's say are all in. */
export function useMobileChatFileEditor({
  client,
  connected,
  path,
  draftKey,
  hostText,
  readOf,
  reload
}: {
  client: RpcClient | null
  connected: boolean
  path: string
  draftKey: string
  /** The chat's whole text as last read; null while unread, or too long to edit here. */
  hostText: string | null
  /** New for every read, even one that found the same text. */
  readOf: unknown
  reload: () => void
}) {
  const [offered, setOffered] = useState<MobileChatFileRefusal | 'yes' | null>(null)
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
    const ask = async (): Promise<MobileChatFileRefusal | 'yes'> => {
      if (!(await hostOffersChatFiles(client))) {
        return 'host'
      }
      const versions = await listMobileChatFileVersions(client, path).catch(() => null)
      if (versions) {
        noteMobileChatFileVersions(path, versions)
      }
      return versions?.length === 0 ? 'original' : 'yes'
    }
    ask().then(
      (answer) => current && setOffered(answer),
      () => {}
    )
    return () => {
      current = false
    }
  }, [client, connected, path])

  const ready = offered === 'yes' && hostText !== null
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
        if (current && text !== null && now) {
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
  }, [draftKey, path, ready])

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

  const leave = useCallback(async (): Promise<void> => {
    if (editing?.read().unsaved) {
      await Promise.race([
        editing.flush(),
        new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS))
      ])
    }
  }, [editing])
  return { refusal: offered === 'yes' ? null : offered, editing, shown, leave }
}
