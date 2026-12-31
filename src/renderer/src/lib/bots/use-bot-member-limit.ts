// `bot-member-limit` for screens, followed as the person's role changes.
import { useSyncExternalStore } from 'react'
import { subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { useConfirmedBotOthersWorkScope } from '@/lib/bot-own-work'
import {
  botMemberReason,
  fileMemberReason,
  sharedBotOnHost,
  workspaceMemberReason
} from '@/lib/workspace/ownership/bot-member-limit'
import { subscribeChatStoreFiles } from '@/lib/files/access/chat-store-file'
import { useNativeChatVisualOwner } from '@/lib/agent-session/tab-identity/native-chat-visual-owner'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import type { Bot } from '#shared/bot-types'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'

export function useWorkspaceMemberReason(workspaceId: string | null): string | null {
  return useSyncExternalStore(subscribeToBotChanges, () =>
    workspaceMemberReason(useAppStore.getState(), workspaceId)
  )
}

/** The same for editing an open file, followed too as its chat starts or stops taking its edits. */
export function useFileMemberReason(
  file: Parameters<typeof fileMemberReason>[1] | null
): string | null {
  return useSyncExternalStore(subscribeToFileLimits, () =>
    file ? fileMemberReason(useAppStore.getState(), file) : null
  )
}

function subscribeToFileLimits(listener: () => void): () => void {
  const stops = [subscribeToBotChanges(listener), subscribeChatStoreFiles(listener)]
  return () => stops.forEach((stop) => stop())
}

/** The same for the bot of the chat drawn here. */
export function useChatMemberReason(): string | null {
  return useWorkspaceMemberReason(useNativeChatVisualOwner()?.worktreeId ?? null)
}

/** The same for renaming, deleting or rewinding a chat: theirs is their own to manage. */
export function useMemberChatReason(bot: Bot | null, sessionId: string | null): string | null {
  const reason = botMemberReason(bot)
  const others = useConfirmedBotOthersWorkScope(reason ? bot : null)
  // Not known yet counts as somebody else's.
  return sessionId && (others === null || others.hasChat(sessionId)) ? reason : null
}

/** Why this person can't change a chat's permissions (`bot`), and the rest of it (`chat`). */
export function useChatMemberLimits(
  target: RuntimeClientTarget,
  sessionId: string | null
): { bot: string | null; chat: string | null } {
  const hostId = getRuntimeTargetHostId(target)
  const bot = useSyncExternalStore(subscribeToBotChanges, () => sharedBotOnHost(hostId))
  return { bot: botMemberReason(bot), chat: useMemberChatReason(bot, sessionId) }
}
