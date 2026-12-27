// A bot works on GitHub as its owner, so its own new pull request arrives as the owner's. It is the
// bot's when its head is a branch of a workspace that bot, or a worker it sent, created on this computer
// or a paired one. The connector drops only a request that carries Studio's own mark, so this decides the
// rest. Anything missing or unreadable counts as the owner's: a run too many beats one of theirs lost.
import type { ConnectorDelivery } from '#shared/connectors/connector-cloud-contract'
import { withTimeout } from '#shared/concurrency/promise-timeout-fallback'
import type { RuntimeWorktreePsSummary } from '#shared/worktree/catalog/runtime-worktree-contracts'
import { splitWorktreeId } from '#shared/worktree/id'
import type { WorktreeMeta } from '#shared/worktree/meta-types'
import type { GitPushTarget, WorkspaceBotOwner } from '#shared/worktree/types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { normalizeLocalBranchName } from '../../runtime/workspaces/catalog/runtime-worktree-selection'
import type { ScopedWorktreeReads } from '../../runtime/workspaces/catalog/scoped-worktree-row-resolution'

type TriggerDelivery = Extract<ConnectorDelivery, { kind: 'trigger' }>
type Repository = { owner: string; repo: string; host?: string }
type Checkout = { branch?: string | null; pushTarget?: GitPushTarget }
type PairedWorkspace = Pick<RuntimeWorktreePsSummary, 'repoId' | 'branch' | 'botOwner'>

export type BotOwnPullRequestDeps = {
  workspaces: () => Record<
    string,
    Pick<WorktreeMeta, 'botOwner' | 'taskFolderMembers' | 'archivedCheckout'>
  >
  checkout: (worktreeId: string, reads: ScopedWorktreeReads) => Promise<Checkout>
  repository: (repoId: string) => Promise<Repository | null>
  pairedComputers: () => Promise<readonly { environmentId: string }[]>
  pairedWorkspaces: (environmentId: string) => Promise<readonly PairedWorkspace[]>
  pairedRepository: (environmentId: string, repoId: string) => Promise<Repository | null>
}

const READ_TIMEOUT_MS = 10_000
const PAIRED_READ_TIMEOUT_MS = 4_000
// Past the default page of 200, which would hide the rest.
const PAIRED_WORKSPACES_MAX = 10_000

export function runtimeBotOwnPullRequestDeps(
  runtime: Pick<
    OrcaRuntimeService,
    | 'requireStore'
    | 'showManagedTerminalWorkspace'
    | 'getRepoSlug'
    | 'listOrchestrationWorkerServers'
    | 'callOrchestrationWorkerServer'
  >
): BotOwnPullRequestDeps {
  const ask = async <T>(environmentId: string, method: string, params: unknown): Promise<T> =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each call names a paired Orca method whose reply is that shape, as readRemoteWorkspace trusts it.
    (await runtime.callOrchestrationWorkerServer(
      environmentId,
      method,
      params,
      PAIRED_READ_TIMEOUT_MS
    )) as T
  return {
    workspaces: () => runtime.requireStore().getAllWorktreeMeta(),
    checkout: (worktreeId, reads) =>
      runtime.showManagedTerminalWorkspace(`id:${worktreeId}`, undefined, reads),
    repository: (repoId) => runtime.getRepoSlug(`id:${repoId}`),
    pairedComputers: () => runtime.listOrchestrationWorkerServers(),
    pairedWorkspaces: async (environmentId) =>
      (
        await ask<{ worktrees?: PairedWorkspace[] }>(environmentId, 'worktree.ps', {
          limit: PAIRED_WORKSPACES_MAX
        })
      ).worktrees ?? [],
    pairedRepository: (environmentId, repoId) =>
      ask(environmentId, 'github.repoSlug', { repo: `id:${repoId}` })
  }
}

export function isBotOwnPullRequest(
  deps: BotOwnPullRequestDeps,
  { botId, event }: Pick<TriggerDelivery, 'botId' | 'event'>
): Promise<boolean> {
  const { pr, place, fromOwner } = event
  // A fork's branch says nothing of a same-named one here.
  if (!pr || !place || !fromOwner || pr.headRepoId !== pr.repoId) {
    return Promise.resolve(false)
  }
  const read = async (): Promise<boolean> =>
    (await createdHere(deps, botId, place, pr.headRef)) ||
    (await createdOnPaired(deps, botId, place, pr.headRef))
  return withTimeout(read(), READ_TIMEOUT_MS, false)
}

function createdBy(owner: WorkspaceBotOwner | undefined, botId: string): boolean {
  return owner?.how === 'created' && !owner.released && owner.botId === botId
}

function pushes({ branch, pushTarget }: Checkout, headRef: string): boolean {
  const local = normalizeLocalBranchName(branch ?? undefined)
  if (!local) {
    return false
  }
  return (
    local === headRef ||
    (pushTarget?.branchName === headRef && (pushTarget.localBranchName ?? local) === local)
  )
}

/** Whether a repository id names `place` ("owner/name"), each id read once. */
function placeCheck(
  place: string,
  repository: (repoId: string) => Promise<Repository | null>
): (repoId: string) => Promise<boolean> {
  const answers = new Map<string, Promise<boolean>>()
  return (repoId) => {
    const known = answers.get(repoId)
    if (known) {
      return known
    }
    const answer = repository(repoId).then(
      (found) =>
        found !== null &&
        (found.host ?? 'github.com') === 'github.com' &&
        `${found.owner}/${found.repo}`.toLowerCase() === place.toLowerCase(),
      () => false
    )
    answers.set(repoId, answer)
    return answer
  }
}

async function createdHere(
  deps: BotOwnPullRequestDeps,
  botId: string,
  place: string,
  headRef: string
): Promise<boolean> {
  const isPlace = placeCheck(place, deps.repository)
  const reads: ScopedWorktreeReads = new Map()
  const owns = Object.entries(deps.workspaces()).map(async ([worktreeId, meta]) => {
    if (!createdBy(meta.botOwner, botId)) {
      return false
    }
    for (const { repoId, branch } of meta.taskFolderMembers ?? []) {
      if (repoId && pushes({ branch }, headRef) && (await isPlace(repoId))) {
        return true
      }
    }
    const repoId = splitWorktreeId(worktreeId)?.repoId
    if (!repoId || !(await isPlace(repoId))) {
      return false
    }
    const checkout =
      meta.archivedCheckout ?? (await deps.checkout(worktreeId, reads).catch(() => ({})))
    return pushes(checkout, headRef)
  })
  return (await Promise.all(owns)).includes(true)
}

async function createdOnPaired(
  deps: BotOwnPullRequestDeps,
  botId: string,
  place: string,
  headRef: string
): Promise<boolean> {
  const computers = await deps.pairedComputers().catch(() => [])
  const owns = computers.map(async ({ environmentId }) => {
    const rows = await deps.pairedWorkspaces(environmentId).catch(() => [])
    const isPlace = placeCheck(place, (repoId) => deps.pairedRepository(environmentId, repoId))
    for (const { repoId, branch, botOwner } of rows) {
      if (createdBy(botOwner, botId) && pushes({ branch }, headRef) && (await isPlace(repoId))) {
        return true
      }
    }
    return false
  })
  return (await Promise.all(owns)).includes(true)
}
