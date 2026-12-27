import { chatPaneKeySessionId } from '../../../src/shared/agent-session/view/chat-pane-address'
import { isBotGroupMemberSession } from '../../../src/shared/bots/groups/bot-group'
import { everyRow, hostAgents, listedAgentVerdict } from '../agents/agent-list-rows'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Target } from './model'

export type ProjectDetails = Pick<Target, 'repo' | 'workspaceName' | 'agentType' | 'workerOf'>
export const paneAddress = (server: string | undefined, paneKey: string) =>
  JSON.stringify([server ?? 'local', paneKey])
export function projectLine(details: ProjectDetails, worker: string) {
  const { repo, workspaceName, workerOf } = details
  return (
    workerOf
      ? [worker, workerOf, repo || workspaceName]
      : [repo, repo === workspaceName ? undefined : workspaceName]
  )
    .filter(Boolean)
    .join(' · ')
}

export function projectChats(
  host: { id: string; name: string },
  info: HostWorktreeInfo,
  workers: ReadonlyMap<string, string>
) {
  const { roots } = hostAgents(
    {
      hosts: [host],
      hostStates: { [host.id]: info.agents ? 'connected' : 'disconnected' },
      worktreeInfo: { [host.id]: info },
      now: Date.now()
    },
    host.id
  )
  const rows = everyRow(roots)
  const parents = new Map(
    rows.map(({ entry, title }) => [
      paneAddress(entry.executionHost?.id, entry.agent.paneKey),
      entry.bot?.name ?? title
    ])
  )
  const automation = new Set(
    info.rows?.filter((row) => row.automationCreated).map((row) => row.worktreeId)
  )
  const chats: Target[] = []
  for (const { entry, title, timeAt } of rows) {
    const { agent, worktreeId, executionHost, repo, workspaceName } = entry
    const sessionId = chatPaneKeySessionId(agent.paneKey)
    if (
      !sessionId ||
      isBotGroupMemberSession(sessionId) ||
      (!executionHost && automation.has(worktreeId)) ||
      agent.botLatestRequest?.from === 'automation'
    ) {
      continue
    }
    const verdict = listedAgentVerdict(agent)
    const parent = verdict ? verdict.childOf : agent.parentPaneKey
    const workerOf =
      workers.get(paneAddress(executionHost?.id, agent.paneKey)) ??
      (parent ? parents.get(paneAddress(executionHost?.id, parent)) : undefined)
    chats.push({
      hostId: host.id,
      computer: host.name,
      worktreeId,
      executionHost: executionHost?.id,
      sessionId,
      title,
      used: timeAt,
      repo: repo?.trim(),
      workspaceName: workspaceName?.trim(),
      agentType: agent.agentType ?? undefined,
      workerOf
    })
  }
  return chats
}
