import type { MobileRenderableRepoIcon } from '../host-screen/host-screen-reply-schema'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { isBotGroupMemberSession } from '../../../src/shared/bots/groups/bot-group'
import { projectChats, paneAddress } from './share-projects'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { botHomeWorktreeId } from '../bots/core/host-bots-read'
import type { PhoneBot } from '../bots/core/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Target } from './model'
import type { ShareHost } from './share-status'

export type ShareTarget = Target & {
  bot?: PhoneBot
  computerKey?: string
  home?: boolean
  offline?: boolean
  fresh?: boolean
  worker?: boolean
  closed?: boolean
  projectKey?: string
  unavailable?: boolean
  icon?: MobileRenderableRepoIcon | null
}
export type BotChat = {
  sessionId: string
  title: string
  used: number
  home: boolean
  closed?: boolean
  workers?: { paneKey: string; hostId?: string }[]
}
export const botKey = (computerKey: string, id: string) => JSON.stringify([computerKey, id])
export const targetKey = (t: Target) =>
  JSON.stringify([t.hostId, t.executionHost ?? LOCAL_EXECUTION_HOST_ID, t.worktreeId, t.sessionId])

export function shareTargets(
  host: ShareHost,
  entries: readonly HomeComputerEntry[],
  info: HostWorktreeInfo | undefined,
  recent: readonly Target[],
  trees: ReadonlyMap<string, readonly BotChat[]>
) {
  const workers = new Map<string, string>()
  const rows = new Map<string, ShareTarget>()
  const homes = new Map<string, ShareTarget>()
  const folder = (executionHost: string | undefined, id: string) =>
    JSON.stringify([executionHost ?? LOCAL_EXECUTION_HOST_ID, id])
  const visits = new Map(recent.filter((t) => t.hostId === host.id).map((t) => [targetKey(t), t]))
  const archived = new Set(info?.rows?.filter((row) => row.isArchived).map((row) => row.worktreeId))
  const add = (row: ShareTarget) => {
    const key = targetKey(row)
    const visit = visits.get(key)
    rows.set(key, { ...row, used: Math.max(visit?.used ?? 0, row.used) })
  }
  for (const entry of entries) {
    if (entry.pairedHostId !== host.id || entry.answer.kind !== 'bots' || !entry.answer.enabled) {
      continue
    }
    const executionHost =
      entry.executionHost === LOCAL_EXECUTION_HOST_ID ? undefined : entry.executionHost
    for (const bot of entry.answer.bots) {
      const worktreeId = botHomeWorktreeId(bot)
      if (!executionHost && archived.has(worktreeId)) {
        continue
      }
      const chats = trees.get(botKey(entry.key, bot.id))
      const home = chats?.find((chat) => chat.home)
      const main = {
        hostId: host.id,
        computer: host.name,
        executionHost,
        worktreeId,
        sessionId: home?.sessionId ?? bot.chatSessionId ?? '',
        title: bot.name,
        used: home?.used ?? 0,
        bot,
        computerKey: entry.key,
        home: true,
        offline: entry.mode === 'offline'
      }
      homes.set(folder(executionHost, worktreeId), main)
      add(main)
      for (const chat of chats ?? []) {
        for (const worker of chat.workers ?? []) {
          workers.set(paneAddress(worker.hostId ?? executionHost, worker.paneKey), bot.name)
        }
        if (!chat.home) {
          add({ ...main, ...chat })
        }
      }
    }
  }
  const merge = (row: Target) => {
    if (!row.executionHost && archived.has(row.worktreeId)) {
      return
    }
    const main = homes.get(folder(row.executionHost, row.worktreeId))
    if (main?.bot && main.computerKey && trees.has(botKey(main.computerKey, main.bot.id))) {
      return
    }
    if (main && row.sessionId === main.sessionId) {
      add({ ...main, used: row.used })
    } else {
      add({ ...main, ...row, home: false })
    }
  }
  const projects = info ? projectChats(host, info, workers) : []
  const byFolder = new Map(projects.map((row) => [folder(row.executionHost, row.worktreeId), row]))
  for (const row of projects) {
    merge(row)
  }
  for (const row of visits.values()) {
    if (
      !isBotGroupMemberSession(row.sessionId) &&
      !rows.has(targetKey(row)) &&
      (!info?.agents || homes.has(folder(row.executionHost, row.worktreeId)))
    ) {
      const cached = byFolder.get(folder(row.executionHost, row.worktreeId))
      merge({
        ...row,
        repo: cached?.repo ?? row.repo,
        workspaceName: cached?.workspaceName ?? row.workspaceName,
        workerOf:
          workers.get(paneAddress(row.executionHost, chatPaneKey(row.sessionId))) ?? row.workerOf
      })
    }
  }
  return [...rows.values()].sort((a, b) => Number(!!b.bot) - Number(!!a.bot) || b.used - a.used)
}
