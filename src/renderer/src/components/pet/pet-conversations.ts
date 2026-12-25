import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { mainAgentState } from '../../../../shared/agent-status/lifecycle/main-agent-status'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export type PetConversation = {
  entry: AgentStatusEntry
  title: string
  bot?: { key: string; name: string; avatar: string }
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
