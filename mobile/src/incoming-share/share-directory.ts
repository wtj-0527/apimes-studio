import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import * as z from 'zod'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../src/shared/execution-host/execution-host'
import { isBotGroupMemberSession } from '../../../src/shared/bots/groups/bot-group'
import type { HostRepoCatalogRow } from '../host-screen/host-screen-reply-schema'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import type { ShareHost } from './share-status'
import { sameChat, type Batch } from './model'
import type { ShareTarget } from './share-targets'

export const digest = (...parts: unknown[]) => bytesToHex(sha256(JSON.stringify(parts)))
export function shareBotGroup(row: ShareTarget) {
  return row.bot
    ? digest(
        row.hostId,
        row.executionHost ?? LOCAL_EXECUTION_HOST_ID,
        row.worktreeId,
        row.installationId,
        row.bot.id,
        row.bot.shareViewer?.accountId
      )
    : undefined
}
export function selectionKey(row: ShareTarget) {
  return digest(
    row.hostId,
    row.executionHost ?? LOCAL_EXECUTION_HOST_ID,
    row.home && row.bot
      ? [
          'bot',
          row.installationId,
          row.bot.id,
          row.bot.shareViewer?.accountId,
          row.worktreeId,
          row.sessionId
        ]
      : row.fresh
        ? ['new', row.projectKey, row.worktreeId]
        : [
            'chat',
            row.installationId,
            row.bot?.id,
            row.bot?.shareViewer?.accountId,
            row.worktreeId,
            row.sessionId
          ]
  )
}
export type Project = { entry: ShareTarget; rows: Worktree[] }
export function projectsFor(
  host: ShareHost,
  info: HostWorktreeInfo | undefined,
  catalog: readonly HostRepoCatalogRow[],
  targets: ShareTarget[]
) {
  const groups = new Map<string, Project>()
  const homes = new Set(info?.botHomeWorktreeIds)
  const group = (id: string, name: string, exec?: string) => {
    const executionHost = exec === LOCAL_EXECUTION_HOST_ID ? undefined : exec
    const projectKey = digest(host.id, executionHost, id)
    let item = groups.get(projectKey)
    if (!item) {
      item = {
        entry: {
          hostId: host.id,
          computer: host.name,
          executionHost,
          projectKey,
          repo: name,
          title: name,
          worktreeId: '',
          sessionId: '',
          used: 0,
          fresh: true,
          unavailable: true
        },
        rows: []
      }
      groups.set(projectKey, item)
    }
    return item
  }
  for (const repo of catalog) {
    group(repo.id, repo.displayName, getRepoExecutionHostId(repo)).entry.icon = repo.repoIcon
  }
  const add = (row: Worktree, exec?: string) => {
    if (
      row.isArchived ||
      row.botHome ||
      row.automationCreated ||
      homes.has(row.worktreeId) ||
      targets.some(
        (t) =>
          t.bot &&
          t.hostId === host.id &&
          t.executionHost === exec &&
          t.worktreeId === row.worktreeId
      )
    ) {
      return
    }
    const item = group(
      row.workspaceKind === 'folder-workspace' ? row.worktreeId : row.repoId || row.worktreeId,
      row.repo || row.displayName,
      exec
    )
    item.rows.push(row)
    if (!item.entry.worktreeId || row.isMainWorktree) {
      item.entry.worktreeId = row.worktreeId
      item.entry.workspaceName = row.displayName
      item.entry.unavailable = false
    }
  }
  for (const row of info?.rows ?? []) {
    add(row, row.hostId === LOCAL_EXECUTION_HOST_ID ? undefined : row.hostId)
  }
  for (const place of info?.wslWorkspaces ?? []) {
    for (const row of place.rows) {
      add(row, place.hostId)
    }
  }
  return [...groups.values()]
}
const session = z.object({
  structuredSession: z.object({ sessionId: z.string().min(1), workspaceId: z.string() }),
  title: z.string().nullish(),
  agent: z.string(),
  used: z.number().optional(),
  updatedAt: z.string().nullish(),
  worker: z.boolean().optional(),
  closed: z.boolean().optional(),
  messageCount: z.number().optional(),
  previewMessages: z.array(z.object({ role: z.string() })).optional()
})
export function projectHistory(project: Project, sessions: unknown[], modern: boolean) {
  const { entry, rows } = project
  const found = new Map<string, ShareTarget>()
  for (const raw of sessions) {
    const result = session.safeParse(raw)
    if (!result.success) {
      continue
    }
    const s = result.data
    if (
      modern
        ? s.worker === undefined
        : !(
            s.messageCount ||
            s.previewMessages?.some((m) => m.role === 'user' || m.role === 'assistant')
          )
    ) {
      continue
    }
    const { sessionId, workspaceId } = s.structuredSession
    const key = JSON.stringify([workspaceId, sessionId])
    const row = rows.find((r) => r.worktreeId === workspaceId)
    if (!row || isBotGroupMemberSession(sessionId) || found.has(key)) {
      continue
    }
    found.set(key, {
      ...entry,
      fresh: false,
      worktreeId: workspaceId,
      workspaceName: row.displayName,
      sessionId,
      title: s.title || s.agent,
      agentType: s.agent,
      used: s.used ?? (Date.parse(s.updatedAt ?? '') || 0),
      closed: s.closed ?? true,
      worker: s.worker
    })
  }
  return { modern, chats: [...found.values()] }
}
export type History = ReturnType<typeof projectHistory>
export function mergeDirectory(
  base: ShareTarget[],
  projects: Project[],
  history: readonly (History | undefined)[]
) {
  const merged = new Map<string, ShareTarget>()
  const add = (row: ShareTarget) => merged.set(selectionKey(row), row)
  for (const row of base) {
    if (row.bot) {
      add(row)
    }
  }
  projects.forEach(({ entry, rows }, i) => {
    const read = history[i]
    const open = base.filter(
      (t) =>
        !t.bot &&
        t.hostId === entry.hostId &&
        t.executionHost === entry.executionHost &&
        rows.some((r) => r.worktreeId === t.worktreeId)
    )
    const recent = new Map<string, ShareTarget>()
    if (read && !read.modern) {
      for (const t of open) {
        recent.set(selectionKey(t), { ...t, repo: entry.repo, projectKey: entry.projectKey })
      }
    }
    for (const t of read?.chats ?? []) {
      const live = open.find((r) => r.sessionId === t.sessionId && r.worktreeId === t.worktreeId)
      recent.set(selectionKey(t), {
        ...t,
        closed: live ? false : t.closed,
        workerOf: t.workerOf || live?.workerOf
      })
    }
    const sorted = [...recent.values()].sort((a, b) => b.used - a.used)
    add({ ...entry, agentType: sorted.find((r) => !isWorker(r))?.agentType })
    for (const child of sorted) {
      add(child)
    }
  })
  for (const row of base) {
    if (
      row.bot ||
      projects.some(
        (p) =>
          p.entry.hostId === row.hostId &&
          p.entry.executionHost === row.executionHost &&
          p.rows.some((r) => r.worktreeId === row.worktreeId)
      )
    ) {
      continue
    }
    const projectKey = digest(row.hostId, row.executionHost, row.worktreeId)
    const repo = row.repo || row.workspaceName || row.computer
    add({ ...row, projectKey, repo, title: repo, fresh: true, sessionId: '', unavailable: true })
    add({ ...row, projectKey, repo })
  }
  return [...merged.values()]
}
export function isWorker(row: ShareTarget) {
  return !!row.worker || !!row.workerOf
}
export function canResumeChoice(batch: Batch, row: ShareTarget) {
  const intent = batch.intent
  return (
    !!intent &&
    !batch.reselect &&
    intent.hostId === row.hostId &&
    intent.key === selectionKey(row) &&
    (!row.bot ||
      !!row.sessionId ||
      (row.home === true && intent.initialHome === true && !intent.resolved)) &&
    (!intent.resolved ||
      (row.fresh ? intent.resolved.worktreeId === row.worktreeId : sameChat(intent.resolved, row)))
  )
}

export function selectedTarget(targets: ShareTarget[], picked: string | undefined) {
  return picked !== undefined
    ? targets.find((t) => selectionKey(t) === picked && !t.unavailable)
    : (targets.find((t) => !isWorker(t) && !t.unavailable && t.home) ??
        targets.find((t) => !isWorker(t) && !t.unavailable && !t.fresh))
}
