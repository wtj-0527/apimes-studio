// What a shared agent's + menu reads from its owner's computer each time it opens here, so the menu
// follows what that computer offers now: the agents for a new chat, and the Windows shells it starts.
import { useCallback, useEffect, useState } from 'react'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotNewChatAgent } from '../../../../../shared/bots/settings/bot-agent-choices'
import {
  BUILT_IN_WINDOWS_TERMINAL_SHELLS,
  type BuiltInWindowsTerminalShell
} from '../../../../../shared/shell/launch/windows-terminal-shell'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { readUntilAnswered } from '#shared/bots/sharing/read-until-answered'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'

async function readSharedBotOwnerAgents(bot: Bot): Promise<BotNewChatAgent[]> {
  const { newChatAgents } = await callBotRpc<{ newChatAgents?: BotNewChatAgent[] }>(
    bot,
    'bots.agentChoices'
  )
  return newChatAgents ?? []
}

/** The owner's computer answered that it won't, or can't, say: asking again changes nothing. */
function refusedByOwner(error: unknown): boolean {
  return (
    error instanceof RuntimeRpcCallError &&
    ['method_not_found', 'forbidden', 'not_found'].includes(error.code)
  )
}

/** The Windows shells the owner's computer would start in `worktreeId`, default first; empty off
 *  Windows, null when it didn't answer (an older host has no such method). */
async function readSharedBotHostShells(
  bot: Bot,
  worktreeId: string
): Promise<BuiltInWindowsTerminalShell[] | null> {
  try {
    const { shells } = await callBotRpc<{ shells?: unknown[] }>(
      bot,
      'session.tabs.terminalShellChoices',
      { worktree: toRuntimeWorktreeSelector(worktreeId) }
    )
    // A shell this build can't name is dropped rather than failing the whole answer.
    return (shells ?? []).filter((shell): shell is BuiltInWindowsTerminalShell =>
      BUILT_IN_WINDOWS_TERMINAL_SHELLS.some((known) => known === shell)
    )
  } catch {
    return null
  }
}

export type SharedBotOwnerAgents = {
  /** The last answer, shown meanwhile when the menu opens again; null before the first. */
  agents: readonly BotNewChatAgent[] | null
  failed: boolean
  retry: () => void
}

/** The agents the owner's computer offers, read each time the menu opens until it answers, refuses,
 *  or has failed too often; `retry` starts over. */
export function useSharedBotOwnerAgents(
  bot: Bot | null,
  shared: boolean,
  menuOpen: boolean
): SharedBotOwnerAgents {
  const key = bot && shared ? botRefKey(bot) : null
  const [answer, setAnswer] = useState<{ key: string; agents: BotNewChatAgent[] } | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!bot || !key || !menuOpen) {
      return
    }
    let live = true
    setFailedKey(null)
    void readUntilAnswered(() => readSharedBotOwnerAgents(bot), {
      stopped: () => !live,
      isFinal: refusedByOwner
    }).then((read) => {
      if (!live) {
        return
      }
      if (read) {
        setAnswer({ key, agents: read.value })
      } else {
        setFailedKey(key)
      }
    })
    return () => {
      live = false
    }
  }, [bot, key, menuOpen, tries])
  const retry = useCallback(() => setTries((count) => count + 1), [])
  return {
    agents: answer?.key === key ? answer.agents : null,
    failed: key !== null && failedKey === key,
    retry
  }
}

/** The shells for the open menu's workspace: the last answer while it was mounted, else null. */
export function useSharedBotHostShells(
  bot: Bot | null,
  shared: boolean,
  menuOpen: boolean,
  worktreeId: string
): readonly BuiltInWindowsTerminalShell[] | null {
  const key = bot && shared ? `${botRefKey(bot)}\n${worktreeId}` : null
  const [answer, setAnswer] = useState<{
    key: string
    shells: BuiltInWindowsTerminalShell[]
  } | null>(null)
  useEffect(() => {
    if (!bot || !key || !menuOpen) {
      return
    }
    let live = true
    void readSharedBotHostShells(bot, worktreeId).then((shells) => {
      if (live && shells) {
        setAnswer({ key, shells })
      }
    })
    return () => {
      live = false
    }
  }, [bot, key, menuOpen, worktreeId])
  return answer?.key === key ? answer.shells : null
}
