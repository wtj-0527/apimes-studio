import { parseBotAvatar } from '../../../../shared/bot-avatar'
import { wornBotOutfit } from '../../../../shared/bots/avatars/bot-avatar-outfit'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { readBots, readBotsEnabled } from '@/lib/bot-catalog'
import { botRefKey, botHostTarget } from '@/lib/bot-hosts'
import { resolveStructuredSessionTab } from '@/lib/agent-session/messaging/structured-message-delivery'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { structuredChatShownName } from '@/runtime/native-chat/naming/structured-chat-shown-name'
import { readStructuredChatTabName } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { agentStatusEntryFromSessionSummary } from '../bots/home-chat/bot-feed-home-status-projection'
import { findBotByWorkspace } from '../../lib/bots/workspaces/bot-workspace'
import { parseAgentStatusPaneIdentity } from '../../../../shared/agent-status/identity/agent-status-worktree-attribution'
import { isStructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import { isBotGroupMemberSession } from '../../../../shared/bots/groups/bot-group'
import { botFallback } from '../../../../shared/bots/avatars/bot-avatar-fallback'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../../shared/bot-types'
import { petConversations, type PetConversation } from './pet-conversations'

function identity(bot: Bot): PetConversation['bot'] {
  const parsed = parseBotAvatar(bot.avatar)
  return {
    key: botRefKey(bot),
    name: bot.name,
    avatar: botFallback(bot),
    mascot:
      parsed?.kind === 'mascot'
        ? { id: parsed.id, color: bot.avatarColor, outfit: wornBotOutfit(bot.avatarOutfit) }
        : undefined,
    upload:
      parsed?.kind === 'upload'
        ? { hostId: bot.hostId, id: bot.id, version: parsed.version }
        : undefined
  }
}

export function petHosts(bots: readonly Bot[]) {
  return Map.groupBy(bots, (bot) => bot.hostId)
}

export function readPetSessions(): PetConversation[] {
  const store = useAppStore.getState()
  const bots = readBotsEnabled() ? readBots() : []
  const candidates = new Map<string, PetConversation>()
  for (const entry of store.agentStatusByPaneKey.values()) {
    const { paneKey, worktreeId } = entry
    if (!worktreeId || entry.orchestration) {
      continue
    }
    const id = chatPaneKeySessionId(paneKey)
    const resolved = id && resolveStructuredSessionTab(worktreeId, id)
    if (id && (!resolved || isBotGroupMemberSession(id))) {
      continue
    }
    const host = resolved ? getRuntimeTargetHostId(resolved.runtime) : undefined
    const workspace = store.getKnownWorktreeById(worktreeId, host)
    if (workspace?.isArchived || workspace?.orchestrationProvenance || workspace?.botOwner) {
      continue
    }
    const bot = findBotByWorkspace(bots, worktreeId, host)
    const tabId = entry.tabId ?? parseAgentStatusPaneIdentity(paneKey)?.tabId
    const terminal = !id && store.tabsByWorktree[worktreeId]?.find((tab) => tab.id === tabId)
    if (!resolved && (!terminal || bot)) {
      continue
    }
    const label = resolved
      ? readStructuredChatTabName(resolved.tab, store)
      : terminal && terminal.customTitle
    candidates.set(paneKey, {
      entry,
      title:
        (bot && bot.chatSessionId === id
          ? translate('bots.chats.home', 'Home Chat')
          : bot && label === entry.agentType
            ? entry.prompt.slice(0, 80)
            : label) ||
        entry.terminalTitle ||
        entry.agentType ||
        entry.prompt.slice(0, 80),
      ...(bot ? { bot: identity(bot) } : {}),
      ...(resolved ? { runtime: resolved.runtime } : {})
    })
  }
  for (const [hostId, group] of petHosts(bots)) {
    const runtime = botHostTarget(hostId)
    const feed = getStructuredAgentSessionStatusFeed(runtime)
    const homes = new Map<string, Bot>(
      group.map((bot) => [folderWorkspaceKey(bot.folderWorkspaceId), bot])
    )
    for (const summary of feed.getSnapshot().values()) {
      const bot = homes.get(summary.workspaceId)
      if (
        !bot ||
        !isStructuredAgentId(summary.agent) ||
        isBotGroupMemberSession(summary.sessionId)
      ) {
        continue
      }
      const observation = feed.getSessionObservation(summary.sessionId)
      const entry = agentStatusEntryFromSessionSummary(summary, observation)
      if (
        candidates.has(entry.paneKey) ||
        store.agentStatusByPaneKey.get(entry.paneKey)?.orchestration
      ) {
        continue
      }
      candidates.set(entry.paneKey, {
        entry,
        bot: identity(bot),
        background: true,
        runtime: observation === 'live' ? runtime : undefined,
        title:
          bot.chatSessionId === summary.sessionId
            ? translate('bots.chats.home', 'Home Chat')
            : (structuredChatShownName(feed, summary.sessionId) ?? '')
      })
    }
  }
  return petConversations([...candidates.values()], store.runtimeAgentOrchestrationByPaneKey)
}
