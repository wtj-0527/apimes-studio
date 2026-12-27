// A bot works on GitHub as its owner, so its own new pull request arrives as the owner's. It is the
// bot's when its head is a branch of a workspace that bot, or a worker it sent, created here. Anything
// missing or unreadable counts as the owner's: a run too many beats one of theirs lost.
import type { ConnectorDelivery } from '#shared/connectors/connector-cloud-contract'
import { withTimeout } from '#shared/concurrency/promise-timeout-fallback'
import { splitWorktreeId } from '#shared/worktree/id'
import type { WorktreeMeta } from '#shared/worktree/meta-types'
import type { GitPushTarget } from '#shared/worktree/types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { normalizeLocalBranchName } from '../../runtime/workspaces/catalog/runtime-worktree-selection'
import type { ScopedWorktreeReads } from '../../runtime/workspaces/catalog/scoped-worktree-row-resolution'

type TriggerDelivery = Extract<ConnectorDelivery, { kind: 'trigger' }>
type Checkout = { branch?: string | null; pushTarget?: GitPushTarget }

export type BotOwnPullRequestDeps = {
  workspaces: () => Record<
    string,
    Pick<WorktreeMeta, 'botOwner' | 'taskFolderMembers' | 'archivedCheckout'>
  >
  checkout: (worktreeId: string, reads: ScopedWorktreeReads) => Promise<Checkout>
  repository: (repoId: string) => Promise<{ owner: string; repo: string; host?: string } | null>
}

const READ_TIMEOUT_MS = 10_000

export function runtimeBotOwnPullRequestDeps(
  runtime: Pick<OrcaRuntimeService, 'requireStore' | 'showManagedTerminalWorkspace' | 'getRepoSlug'>
): BotOwnPullRequestDeps {
  return {
    workspaces: () => runtime.requireStore().getAllWorktreeMeta(),
    checkout: (worktreeId, reads) =>
      runtime.showManagedTerminalWorkspace(`id:${worktreeId}`, undefined, reads),
    repository: (repoId) => runtime.getRepoSlug(`id:${repoId}`)
  }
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

export function isBotOwnPullRequest(
  deps: BotOwnPullRequestDeps,
  { botId, event }: Pick<TriggerDelivery, 'botId' | 'event'>
): Promise<boolean> {
  const { pr, place, fromOwner } = event
  // A fork's branch says nothing of a same-named one here.
  if (!pr || !place || !fromOwner || pr.headRepoId !== pr.repoId) {
    return Promise.resolve(false)
  }
  return withTimeout(ownsHead(deps, botId, place, pr.headRef), READ_TIMEOUT_MS, false)
}

async function ownsHead(
  deps: BotOwnPullRequestDeps,
  botId: string,
  place: string,
  headRef: string
): Promise<boolean> {
  const repositories = new Map<string, Promise<boolean>>()
  const isPlace = (repoId: string): Promise<boolean> => {
    const known = repositories.get(repoId)
    if (known) {
      return known
    }
    const read = deps.repository(repoId).then(
      (found) =>
        found !== null &&
        (found.host ?? 'github.com') === 'github.com' &&
        `${found.owner}/${found.repo}`.toLowerCase() === place.toLowerCase(),
      () => false
    )
    repositories.set(repoId, read)
    return read
  }
  const reads: ScopedWorktreeReads = new Map()
  const owns = Object.entries(deps.workspaces()).map(async ([worktreeId, meta]) => {
    const owner = meta.botOwner
    if (owner?.how !== 'created' || owner.released || owner.botId !== botId) {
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
