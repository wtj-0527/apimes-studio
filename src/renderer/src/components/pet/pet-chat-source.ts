import { structuralValuesEqual } from '../../../../shared/collections/structural-value-equality'
import { createPetPictures } from './pet-avatar-upload'
import { stablePetEntries, petPreview } from './pet-conversations'
import type { AgentSessionHistoryResult } from '../../../../shared/agent-session/agent-session-wire'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { useEffect, useState } from 'react'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { subscribeStructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-name-observation'
import { petHosts, readPetSessions } from './pet-session-source'
import type { PetConversation, PetUpload } from './pet-conversations'
import { findStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner-registry'
import { latestStructuredAgentSessionAssistantMessage } from '../../../../shared/agent-session/requests/structured-agent-session-latest-request'
import { pendingStructuredSessionPrompts } from '../../../../shared/agent-session/view/structured-agent-session-message-projection'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import type { PetCommand } from '../../../../shared/pets/desktop-pet'
import type { ChatData, ChatRow } from '../../../../shared/pets/pet-chat'
import type { Translate } from '@/i18n/use-translate'
import { chatLabels } from './pet-chat-labels'

type Reader = NonNullable<ReturnType<typeof findStructuredAgentSessionReadOwner>>
function readRows(
  sessions: PetConversation[],
  watch?: string,
  readers?: Set<Reader>,
  picture?: (upload: PetUpload) => string | undefined
): ChatRow[] {
  const rows: ChatRow[] = []
  for (const { entry, title, bot, runtime } of sessions) {
    const { paneKey, worktreeId, state } = entry
    if (!worktreeId) {
      continue
    }
    const id = chatPaneKeySessionId(paneKey)
    const reader =
      paneKey === watch && id && runtime
        ? findStructuredAgentSessionReadOwner(id, runtime)
        : undefined
    if (reader?.getSnapshot().current) {
      readers?.add(reader)
    }
    const snapshot = reader?.getSnapshot()
    const live = snapshot?.current && snapshot.state.status === 'ready' ? snapshot.state : null
    let waiting = state === 'waiting' || state === 'blocked' || !!entry.interactivePrompt
    let text = entry.lastAssistantMessageIsToolOutput
      ? ''
      : (entry.lastAssistantMessage ??
        (state === 'working' ? '' : entry.lastCompletedAssistantMessage) ??
        '')
    if (live) {
      waiting ||=
        pendingStructuredSessionPrompts({
          journalItems: live.items,
          currentRequests: live.currentRequests,
          actionablePromptIds: live.actionablePromptIds
        }).length > 0
      const tail = live.items.slice(-32)
      const latest = latestStructuredAgentSessionAssistantMessage(tail)
      if (latest) {
        text = latest
      }
    }
    rows.push({
      paneKey,
      worktreeId,
      title,
      avatar: bot?.avatar,
      updated: entry.updatedAt,
      preview: petPreview(entry),
      mascot: bot?.mascot,
      avatarSrc: bot?.upload && picture?.(bot.upload),
      waiting,
      working: state === 'working',
      writable: !!runtime && !waiting && !entry.restoredUnconfirmed,
      text: waiting ? '' : text.slice(-24000)
    })
  }
  return rows
}

export async function replyToPet(command: Extract<PetCommand, { reply: unknown }>): Promise<void> {
  const { reply, worktreeId, id } = command
  try {
    const { sendMessageToAgent } = await import('@/lib/agent-session/messaging/agent-message-send')
    const sessionId = chatPaneKeySessionId(reply.paneKey)
    const session = readPetSessions().find((item) => item.entry.paneKey === reply.paneKey)
    const row = session && readRows([session], reply.paneKey)[0]
    if (!sessionId || !row?.writable || row.worktreeId !== worktreeId) {
      window.api.pet.replyResult(id, 'unavailable')
      return
    }
    if (session?.background && session.runtime) {
      const { sendStructuredAgentSessionMessage } =
        await import('@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender')
      const sent = sendStructuredAgentSessionMessage({
        sessionId,
        target: session.runtime,
        text: reply.text.trim(),
        callerKeepsText: true
      })
      const outcome = await sent?.outcome
      window.api.pet.replyResult(
        id,
        outcome === 'recorded' ? 'sent' : outcome === 'unconfirmed' ? 'unconfirmed' : 'failed'
      )
      return
    }
    const result = await sendMessageToAgent({
      worktreeId,
      target: { kind: 'structured-session', sessionId },
      prompt: reply.text
    })
    window.api.pet.replyResult(
      id,
      result.status === 'sent' ? 'sent' : result.status === 'unconfirmed' ? 'unconfirmed' : 'failed'
    )
  } catch {
    window.api.pet.replyResult(id, 'unavailable')
  }
}

function schedulePetRefresh(signal: AbortSignal, refresh: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return () => {
    if (timer === undefined && !signal.aborted) {
      timer = setTimeout(() => {
        timer = undefined
        refresh()
      }, 180)
    }
  }
}

function subscribePetSource(
  hosts: ReturnType<typeof petHosts>,
  chat: boolean,
  refresh: (readers: Set<Reader>, schedule: () => void) => void
) {
  const controller = new AbortController()
  const subs = new Map<Reader, () => void>()
  const schedule = schedulePetRefresh(controller.signal, update)
  function update() {
    const readers = new Set<Reader>()
    refresh(readers, schedule)
    for (const [reader, stop] of subs) {
      if (!readers.has(reader)) {
        stop()
        subs.delete(reader)
      }
    }
    for (const reader of readers) {
      if (!subs.has(reader)) {
        subs.set(reader, reader.subscribe(schedule))
      }
    }
  }
  const observer = new MutationObserver(schedule)
  if (chat) {
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style']
    })
  }
  const stops = [
    subscribeAppStoreKeys(
      [
        'agentStatusByPaneKey',
        'runtimeAgentOrchestrationByPaneKey',
        'unifiedTabsByWorktree',
        'tabsByWorktree',
        'worktreesByRepo',
        'detectedWorktreesByRepo'
      ],
      schedule
    )
  ]
  if (chat) {
    stops.push(subscribeStructuredChatTabNames(schedule))
  }
  for (const host of hosts.keys()) {
    const feed = getStructuredAgentSessionStatusFeed(botHostTarget(host))
    stops.push(feed.activate(), feed.subscribe(schedule))
  }

  update()
  return () => {
    controller.abort()
    observer.disconnect()
    for (const stop of stops) {
      stop()
    }
    for (const stop of subs.values()) {
      stop()
    }
  }
}

export function usePetSource(options?: { t: Translate; language: number; watch?: string }) {
  const { t, language, watch } = options ?? {}
  const bots = useBots(useBotsEnabled())
  const [data, setData] = useState<ChatData>()
  const [entries, setEntries] = useState<PetConversation['entry'][]>([])
  useEffect(() => {
    const controller = new AbortController()
    let fallback: { updated: number; text: string; waiting: boolean } | undefined
    const picture = createPetPictures(controller.signal)
    let fetching = false
    function loadTail(row: ChatRow, runtime: PetConversation['runtime'], schedule: () => void) {
      const sessionId = chatPaneKeySessionId(row.paneKey)
      if (!sessionId || !runtime || fetching || row.waiting) {
        return
      }
      fetching = true
      void callStructuredAgentSession<AgentSessionHistoryResult>(
        runtime,
        'agentSession.history',
        { sessionId, direction: 'tail', limit: 12 },
        { signal: controller.signal }
      )
        .then(({ page }) => {
          if (controller.signal.aborted || page.sessionId !== sessionId) {
            return
          }
          fallback = {
            updated: row.updated,
            text: latestStructuredAgentSessionAssistantMessage(page.items).slice(-24000),
            waiting: !!page.actionablePromptIds?.length
          }
          schedule()
        })
        .catch(() => {})
        .finally(() => {
          fetching = false
        })
    }
    function refresh(readers: Set<Reader>, schedule: () => void) {
      const sessions = readPetSessions()
      setEntries((previous) => stablePetEntries(previous, sessions))
      if (!t) {
        return
      }
      const rows = readRows(
        sessions,
        watch,
        readers,
        watch ? (upload) => picture(upload, schedule) : undefined
      )
      const selected = watch && rows.find((row) => row.paneKey === watch)
      if (selected && readers.size === 0 && !selected.waiting) {
        if (fallback?.updated === selected.updated) {
          selected.text = fallback.text || selected.text
          if (fallback.waiting) {
            selected.waiting = true
            selected.writable = false
            selected.text = ''
          }
        } else {
          loadTail(
            selected,
            sessions.find((item) => item.entry.paneKey === watch)?.runtime,
            schedule
          )
        }
      }
      const root = document.documentElement
      const css = getComputedStyle(root)
      const dot = css.getPropertyValue('--text-link') || css.getPropertyValue('--callout-note')
      const next = {
        rows,
        dark: root.classList.contains('dark'),
        labels: { ...chatLabels(t), dot }
      }
      setData((previous) => (structuralValuesEqual(previous, next) ? previous : next))
    }
    const stop = subscribePetSource(petHosts(bots), !!t, refresh)
    return () => {
      controller.abort()
      stop()
    }
  }, [t, language, watch, bots])
  return { chat: t ? data : undefined, entries }
}
