import type { AgentSessionHistoryResult } from '../../../../shared/agent-session/agent-session-wire'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { resolveStructuredSessionTab } from '@/lib/agent-session/messaging/structured-message-delivery'
import { findStructuredAgentSessionReadOwner } from '@/components/native-chat/session/structured/read/structured-agent-session-read-owner-registry'
import { latestStructuredAgentSessionAssistantMessage } from '../../../../shared/agent-session/requests/structured-agent-session-latest-request'
import { pendingStructuredSessionPrompts } from '../../../../shared/agent-session/view/structured-agent-session-message-projection'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import type { PetCommand } from '../../../../shared/pets/desktop-pet'
import type { ChatData, ChatRow } from '../../../../shared/pets/pet-chat'
import type { Translate } from '@/i18n/use-translate'
import { chatLabels } from './pet-chat-labels'

type Reader = NonNullable<ReturnType<typeof findStructuredAgentSessionReadOwner>>
function readRows(watch?: string, readers?: Set<Reader>, only?: string): ChatRow[] {
  const { agentStatusByPaneKey } = useAppStore.getState()
  const rows: ChatRow[] = []
  for (const entry of agentStatusByPaneKey.values()) {
    const { paneKey, worktreeId, state } = entry
    if (!worktreeId || (only && paneKey !== only)) {
      continue
    }
    const id = chatPaneKeySessionId(paneKey)
    const resolved = id ? resolveStructuredSessionTab(worktreeId, id) : null
    if (id && !resolved) {
      continue
    }
    const reader =
      paneKey === watch && id && resolved
        ? findStructuredAgentSessionReadOwner(id, resolved.runtime)
        : undefined
    if (reader?.getSnapshot().current) {
      readers?.add(reader)
    }
    const snapshot = reader?.getSnapshot()
    const live = snapshot?.current && snapshot.state.status === 'ready' ? snapshot.state : null
    let waiting = state === 'waiting' || state === 'blocked' || !!entry.interactivePrompt
    let tool = !!entry.lastAssistantMessageIsToolOutput || !!entry.toolName
    let text = entry.lastAssistantMessageIsToolOutput
      ? ''
      : (entry.lastAssistantMessage ?? entry.lastCompletedAssistantMessage ?? '')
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
      const body = tail.findLast(
        (item) => item.body.kind === 'tool-call' || item.body.kind === 'message'
      )?.body
      tool ||=
        body?.kind === 'tool-call' ||
        (body?.kind === 'message' &&
          body.role === 'assistant' &&
          body.blocks.some((b) => b.type !== 'text'))
    }
    rows.push({
      paneKey,
      worktreeId,
      title:
        resolved?.tab.label || entry.terminalTitle || entry.agentType || entry.prompt.slice(0, 80),
      updated: entry.updatedAt,
      preview: entry.lastAssistantMessageIsToolOutput ? '' : (entry.lastAssistantMessage ?? ''),
      waiting,
      working: state === 'working',
      writable: !!resolved && !waiting && !entry.restoredUnconfirmed,
      tool,
      text: waiting ? '' : text.slice(-24000)
    })
  }
  return rows.sort((a, b) => b.updated - a.updated)
}

export async function replyToPet(command: Extract<PetCommand, { reply: unknown }>): Promise<void> {
  const { reply, worktreeId, id } = command
  try {
    const { sendMessageToAgent } = await import('@/lib/agent-session/messaging/agent-message-send')
    const sessionId = chatPaneKeySessionId(reply.paneKey)
    const row = readRows(reply.paneKey, undefined, reply.paneKey)[0]
    if (!sessionId || !row?.writable || row.worktreeId !== worktreeId) {
      window.api.pet.replyResult(id, 'unavailable')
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

export function usePetChat(
  enabled: boolean,
  t: Translate,
  language: number,
  watch?: string
): ChatData | undefined {
  const [data, setData] = useState<ChatData>()
  useEffect(() => {
    if (!enabled) {
      setData(undefined)
      return
    }
    const controller = new AbortController()
    let fallback: { updated: number; text: string; waiting: boolean; tool: boolean } | undefined
    let fetching = false
    function loadTail(row: ChatRow) {
      const sessionId = chatPaneKeySessionId(row.paneKey)
      const target = sessionId && resolveStructuredSessionTab(row.worktreeId, sessionId)
      if (!sessionId || !target || fetching || row.waiting) {
        return
      }
      fetching = true
      void callStructuredAgentSession<AgentSessionHistoryResult>(
        target.runtime,
        'agentSession.history',
        { sessionId, direction: 'tail', limit: 12 },
        { signal: controller.signal }
      )
        .then(({ page }) => {
          if (controller.signal.aborted || page.sessionId !== sessionId) {
            return
          }
          const latest = page.items.findLast(
            (item) => item.body.kind === 'tool-call' || item.body.kind === 'message'
          )?.body
          fallback = {
            updated: row.updated,
            text: latestStructuredAgentSessionAssistantMessage(page.items).slice(-24000),
            waiting: !!page.actionablePromptIds?.length,
            tool:
              latest?.kind === 'tool-call' ||
              (latest?.kind === 'message' &&
                latest.role === 'assistant' &&
                latest.blocks.some((b) => b.type !== 'text'))
          }
          schedule()
        })
        .catch(() => {})
        .finally(() => {
          fetching = false
        })
    }
    const subs = new Map<Reader, () => void>()
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule() {
      if (!timer) {
        timer = setTimeout(refresh, 180)
      }
    }
    function refresh() {
      timer = undefined
      const readers = new Set<Reader>()
      const rows = readRows(watch, readers)
      const selected = watch && rows.find((row) => row.paneKey === watch)
      if (selected && readers.size === 0 && !selected.waiting) {
        if (fallback?.updated === selected.updated) {
          selected.text = fallback.text || selected.text
          selected.tool = selected.tool || fallback.tool
          if (fallback.waiting) {
            selected.waiting = true
            selected.writable = false
            selected.text = ''
          }
        } else {
          loadTail(selected)
        }
      }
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
      const root = document.documentElement
      const css = getComputedStyle(root)
      const dot = css.getPropertyValue('--text-link') || css.getPropertyValue('--callout-note')
      setData({ rows, dark: root.classList.contains('dark'), labels: { ...chatLabels(t), dot } })
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style']
    })
    const stop = subscribeAppStoreKeys(['agentStatusByPaneKey', 'unifiedTabsByWorktree'], schedule)
    refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
      stop()
      observer.disconnect()
      for (const unsubscribe of subs.values()) {
        unsubscribe()
      }
    }
  }, [enabled, t, language, watch])
  return enabled ? data : undefined
}
