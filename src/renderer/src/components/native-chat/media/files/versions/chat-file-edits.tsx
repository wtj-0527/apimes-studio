// Who last changed each of a chat's files, for its cards, and the tabs showing one to read it again.
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { rereadEditedChatImage } from '@/components/editor/document-images/local-image-src-cache'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { notifyEditorFileCacheStale } from '@/lib/editor/autosave/editor-autosave'
import { noteChatFilesOf } from '@/lib/files/access/chat-file-flush'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-types'
import { chatFileEditOf, type ChatFileEdit } from '#shared/chat-files/chat-file-edit'
import type { ChatFileWords } from '#shared/native-chat/chat-files/chat-file-words'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'

type ChatFileEdits = { latest: ReadonlyMap<string, ChatFileEdit>; agentName?: string | undefined }

const ChatFileEditsContext = createContext<ChatFileEdits>({ latest: new Map() })

export const useChatFileEdit = (path: string): ChatFileEdit | undefined =>
  useContext(ChatFileEditsContext).latest.get(path)

export function useChatFileWords(): ChatFileWords {
  const t = useTranslate()
  const locale = useIntlLocale()
  const viewer = useAppStoreKey('orcaProfileAuthStatus', (status) => status?.cloud?.userId)
  const { agentName } = useContext(ChatFileEditsContext)
  return { t, locale, viewer, agentName }
}

export function ChatFileEditsProvider({
  sessionId,
  journalItems,
  target,
  agentName,
  children
}: {
  sessionId: string
  journalItems: readonly AgentJournalRenderItem[]
  target: RuntimeClientTarget
  agentName?: string | undefined
  children: ReactNode
}): React.JSX.Element {
  useEffect(() => noteChatFilesOf(sessionId, journalItems), [sessionId, journalItems])
  // As text, so a reply streaming in below redraws no card.
  const told = JSON.stringify(
    journalItems.flatMap((item) => {
      const edit = item.body.kind === 'status' ? chatFileEditOf(item.body) : null
      return edit ? [edit] : []
    })
  )
  const value = useMemo(() => {
    const latest = new Map<string, ChatFileEdit>()
    const edits: ChatFileEdit[] = JSON.parse(told)
    for (const edit of edits) {
      if (edit.revision >= (latest.get(edit.path)?.revision ?? 0)) {
        latest.set(edit.path, edit)
      }
    }
    return { latest, agentName }
  }, [told, agentName])
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  useEffect(() => showNewVersions(environmentId, value.latest), [environmentId, value])
  return <ChatFileEditsContext value={value}>{children}</ChatFileEditsContext>
}

const shown = new Map<string, number>()

/** Nothing watches a file on another computer, so its tab reads it again once the chat says it changed. */
function showNewVersions(
  environmentId: string | null,
  latest: ReadonlyMap<string, ChatFileEdit>
): void {
  for (const { path, revision } of latest.values()) {
    const key = JSON.stringify([environmentId, path])
    if (shown.get(key) === revision) {
      continue
    }
    shown.set(key, revision)
    rereadEditedChatImage(path)
    for (const file of useAppStore.getState().openFiles) {
      if (
        file.filePath === path &&
        (file.runtimeEnvironmentId?.trim() || null) === environmentId &&
        // Unsaved edits meet the new version when they are saved.
        !file.isDirty
      ) {
        notifyEditorFileCacheStale(file.id)
      }
    }
  }
}
