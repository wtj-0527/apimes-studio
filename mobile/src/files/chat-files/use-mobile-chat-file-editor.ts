import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import {
  loadDocumentEditDraft,
  releaseDocumentEditDraft,
  saveDocumentEditDraft
} from '../../drafts/document-edit-draft-rows'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  hostOffersChatFiles,
  listMobileChatFileVersions,
  saveMobileChatFile
} from './mobile-chat-file-client'
import { createMobileChatFileEditing, type MobileChatFileEditing } from './mobile-chat-file-editing'
import { noteMobileChatFileVersions, useMobileChatFileEdit } from './mobile-chat-file-edits'

const LEAVE_WAIT_MS = 2_000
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
  const [offered, setOffered] = useState<boolean | null>(null)
  const [editing, setEditing] = useState<MobileChatFileEditing | null>(null)
  const live = useRef({ client, connected, hostText })
  useLayoutEffect(() => {
    live.current = { client, connected, hostText }
  })
  const seen = useRef(0)
  const savesAtReload = useRef(0)
  const learnVersions = useCallback(async (): Promise<void> => {
    const { client: host } = live.current
    if (host) {
      noteMobileChatFileVersions(path, await listMobileChatFileVersions(host, path))
    }
  }, [path])

  useEffect(() => {
    if (!client || !connected) {
      return
    }
    let current = true
    hostOffersChatFiles(client).then(
      (offers) => {
        if (current) {
          setOffered(offers)
          if (offers) {
            void learnVersions().catch(() => {})
          }
        }
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [client, connected, learnVersions])

  const ready = offered === true && hostText !== null
  useEffect(() => {
    if (!ready) {
      return
    }
    let current = true
    let opened: MobileChatFileEditing | null = null
    void loadDocumentEditDraft(draftKey).then((draft) => {
      const { hostText: text } = live.current
      if (!current || text === null) {
        return
      }
      opened = createMobileChatFileEditing({
        hostText: text,
        draft: draft ?? null,
        connected: () => live.current.connected && live.current.client !== null,
        keepDraft: (kept) =>
          saveDocumentEditDraft(draftKey, kept && { ...kept, savedAt: Date.now() }),
        onSaved: (revision) => {
          seen.current = Math.max(seen.current, revision)
          void learnVersions().catch(() => {})
        },
        save: ({ content, base, overwrite, aside }) => {
          const { client: host } = live.current
          if (!host) {
            throw new Error('offline')
          }
          return saveMobileChatFile(host, {
            path,
            content: new TextEncoder().encode(content),
            ...(base ? { base: { signature: base } } : {}),
            ...(overwrite ? { overwrite } : {}),
            ...(aside ? { aside } : {})
          })
        }
      })
      savesAtReload.current = 0
      setEditing(opened)
    })
    return () => {
      current = false
      setEditing(null)
      void opened?.flush().finally(() => {
        opened?.dispose()
        releaseDocumentEditDraft(draftKey)
      })
    }
  }, [draftKey, learnVersions, path, ready])

  useEffect(() => {
    if (editing && connected) {
      void editing.flush()
    }
  }, [connected, editing])
  useEffect(
    () =>
      editing
        ? onPageAppInactive(
            () => void editing.flush(),
            () => editing.read().unsaved
          )
        : undefined,
    [editing]
  )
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
    if (editing && !unsaved && newest > seen.current) {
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
  return { offered, editing, shown, leave }
}
