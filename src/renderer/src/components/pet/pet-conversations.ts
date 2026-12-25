import type { BotRef } from '@/lib/bot-hosts'
import type { ChatRow } from '../../../../shared/pets/pet-chat'
import {
  AGENT_STATUS_STALE_AFTER_MS,
  isAgentStatusFresh
} from '../../../../shared/agent-status/contracts/agent-status-freshness'
import { agentAttentionTurnAt } from '../../../../shared/agent-status/presentation/agent-turn-unread'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { mainAgentState } from '../../../../shared/agent-status/lifecycle/main-agent-status'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export type PetUpload = BotRef & { version: string }
export type PetConversation = {
  entry: AgentStatusEntry
  title: string
  bot?: {
    key: string
    name: string
    avatar: string
    mascot?: ChatRow['mascot']
    upload?: PetUpload
  }
  runtime?: RuntimeClientTarget
  background?: boolean
}

export function petConversations(
  candidates: PetConversation[],
  dispatches: Readonly<Record<string, unknown>>
): PetConversation[] {
  const chats: PetConversation[] = []
  const personal: PetConversation[] = []
  const counts = new Map<string, number>()
  for (const candidate of candidates) {
    const { entry, bot } = candidate
    if (entry.orchestration || dispatches[entry.paneKey]) {
      continue
    }
    const state = mainAgentState(entry)
    const conversation = entry.mainAgent
      ? {
          ...candidate,
          entry: {
            ...entry,
            state,
            stateStartedAt: entry.mainAgent.stateStartedAt,
            updatedAt:
              entry.children?.length || entry.subagents?.length
                ? entry.mainAgent.stateStartedAt
                : entry.updatedAt
          }
        }
      : candidate
    if (bot) {
      counts.set(bot.key, (counts.get(bot.key) ?? 0) + 1)
      chats.push(conversation)
    } else {
      personal.push(conversation)
    }
  }
  const visible = chats.length ? chats : personal
  visible.sort((a, b) => b.entry.updatedAt - a.entry.updatedAt)
  return visible.map((chat) => {
    const { bot, title } = chat
    if (!bot) {
      return chat
    }
    const label = title.trim() || chat.entry.prompt.trim().slice(0, 80)
    return {
      ...chat,
      title:
        counts.get(bot.key) === 1 || !label || label === bot.name
          ? bot.name
          : `${bot.name} · ${label}`
    }
  })
}

export function petPreview(entry: AgentStatusEntry): string {
  return entry.lastAssistantMessageIsToolOutput ? '' : (entry.lastAssistantMessage ?? '')
}

export function petTargetEntry(entries: AgentStatusEntry[], now: number) {
  return (
    entries.find(
      (entry) =>
        (entry.state === 'waiting' || entry.state === 'blocked' || entry.interactivePrompt) &&
        isAgentStatusFresh(entry, now, AGENT_STATUS_STALE_AFTER_MS)
    ) ?? entries[0]
  )
}

export function stablePetEntries(
  previous: AgentStatusEntry[],
  sessions: PetConversation[]
): AgentStatusEntry[] {
  if (
    previous.length === sessions.length &&
    sessions.every(({ entry }, index) => {
      const prior = previous[index]
      return (
        prior === entry ||
        (prior.paneKey === entry.paneKey &&
          prior.worktreeId === entry.worktreeId &&
          prior.state === entry.state &&
          prior.workingMode === entry.workingMode &&
          prior.stateStartedAt === entry.stateStartedAt &&
          prior.updatedAt === entry.updatedAt &&
          prior.interactivePrompt === entry.interactivePrompt &&
          prior.restoredUnconfirmed === entry.restoredUnconfirmed &&
          prior.structuredHostOwned === entry.structuredHostOwned &&
          prior.evidenceObservedAt === entry.evidenceObservedAt &&
          prior.mirroredEvidenceReceivedAt === entry.mirroredEvidenceReceivedAt &&
          prior.mainAgent?.outcome === entry.mainAgent?.outcome &&
          prior.interrupted === entry.interrupted &&
          agentAttentionTurnAt(prior) === agentAttentionTurnAt(entry))
      )
    })
  ) {
    return previous
  }
  return sessions.map((item) => item.entry)
}
