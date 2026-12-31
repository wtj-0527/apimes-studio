import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { moveHomeBotPins } from '../home/bots/home-bot-pins'
import {
  hostWorkspaceIds,
  joinedPageStorage,
  moveHostPageStorage
} from '../mobile-web-shell/page-storage/move-host-page-storage'
import { mutateStoredHosts } from './host-list-mutation-queue'
import { readStoredHostProfilesForMutation, withoutOtherSignIns } from './host-metadata-store'
import { withPersonalName } from './host-name-identity'
import type { StoredHostProfile } from './host-profile'
import { loadKeptHosts } from './host-store'
import { mayBeSame, type HostFacts, type HostPair } from './same-host'

/** What a merge asks of the app. */
export type MergeContext = {
  /** Reads the account's list again, for `facts` to go by. */
  refresh: () => Promise<void>
  facts: () => HostFacts
  /** The workspaces this phone last saw on a host. */
  workspacesOf: (hostId: string) => readonly FormerWorkspace[]
  /** Clears what is left of a host that is off the list already. */
  remove: (hostId: string) => Promise<void>
}
type FormerWorkspace = NonNullable<StoredHostProfile['formerWorkspaces']>[number]

const union = (...lists: (readonly string[] | undefined)[]) => [
  ...new Set(lists.flatMap((list) => list ?? []))
]

/** The first with a name wins. */
function joinedWorkspaces(...lists: (readonly FormerWorkspace[] | undefined)[]) {
  const byId = new Map<string, FormerWorkspace>()
  for (const workspace of lists.flatMap((list) => list ?? [])) {
    byId.set(workspace.id, { ...workspace, ...byId.get(workspace.id) })
  }
  return [...byId.values()]
}

const done = (hostId: string) =>
  mutateStoredHosts((hosts) =>
    hosts.some(({ id, merging }) => id === hostId && merging)
      ? hosts.map((host) => (host.id === hostId ? { ...host, merging: undefined } : host))
      : hosts
  )

/** The list with the old host's name and history on the kept one, and the old one off it. */
function merged(
  hosts: readonly StoredHostProfile[],
  { kept, old }: HostPair,
  workspaces: readonly FormerWorkspace[]
): StoredHostProfile[] {
  const was = hosts.find(({ id }) => id === old.hostId)!
  const install = was.lastKnownInstallationId
  // Another host may reach that same installation, whose pins these then are too.
  const isOwnInstall =
    install && !hosts.some((host) => host !== was && host.lastKnownInstallationId === install)
  return hosts.flatMap((host) => {
    if (host.id !== kept.hostId) {
      return host === was ? [] : [host]
    }
    const named =
      host.personalName === undefined && was.personalName !== undefined
        ? withPersonalName(host, was.personalName, hosts)
        : host
    return [
      {
        ...named,
        mergedFrom: union(host.mergedFrom, [was.id], was.mergedFrom),
        formerKeys: union(host.formerKeys, [was.publicKeyB64], was.formerKeys),
        formerWorkspaces: joinedWorkspaces(host.formerWorkspaces, workspaces, was.formerWorkspaces),
        apartFrom: union(host.apartFrom, was.apartFrom),
        merging: { hostId: was.id, ...(isOwnInstall ? { installationId: install } : {}) }
      }
    ]
  })
}

/** Brings over what the phone kept for a host that is off the list, so nothing can go to a computer that
 *  is still there. Each step can be done again; what fails stays where it was. */
async function moveData(hostId: string, context: MergeContext): Promise<void> {
  const hosts = await readStoredHostProfilesForMutation()
  const merging = hosts.find(({ id }) => id === hostId)?.merging
  if (!merging) {
    return
  }
  const { hostId: oldId, installationId } = merging
  if (hosts.some(({ id }) => id === oldId)) {
    // Both are there, so nothing was merged; their person is asked anew.
    return done(hostId)
  }
  const local = `${hostId}\n${LOCAL_EXECUTION_HOST_ID}`
  const steps = [
    () => moveHostPageStorage(oldId, hostId),
    () =>
      moveHomeBotPins(
        new Map([
          [`${oldId}\n${LOCAL_EXECUTION_HOST_ID}`, local],
          ...(installationId ? [[`install:${installationId}`, local] as const] : [])
        ])
      ),
    async () => (await import('../incoming-share/move-host-shares')).moveHostShares(oldId, hostId),
    async () =>
      (await import('../platform/downloads/download-results')).copyDownloads(oldId, hostId)
  ]
  let isMoved = true
  for (const step of steps) {
    await step().catch(() => (isMoved = false))
  }
  if (isMoved) {
    await context.remove(oldId)
    await done(hostId)
  }
}

let running: Promise<unknown> = Promise.resolve()
const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
  const run = running.then(task)
  running = run.catch(() => undefined)
  return run
}

/** Makes an old host the one that connects. One write to the host list decides it, checked as it is
 *  written: before it nothing has changed, and after it the old host is gone. False when the two are no
 *  longer what their person was asked about. */
export function mergeHosts(asked: HostPair, context: MergeContext): Promise<boolean> {
  return inTurn(async () => {
    // The answer may come long after the list it was asked on.
    await context.refresh()
    const isAsAsked = (hosts: readonly StoredHostProfile[]) => {
      const now = mayBeSame(hosts, asked.kept.hostId, context.facts())
      return (
        now?.kept.publicKey === asked.kept.publicKey &&
        now.old.hostId === asked.old.hostId &&
        now.old.publicKey === asked.old.publicKey
      )
    }
    if (!isAsAsked(await loadKeptHosts())) {
      return false
    }
    const { hostId: oldId } = asked.old
    // Throws while there is no room for both hosts' drafts.
    await joinedPageStorage(oldId, asked.kept.hostId)
    const workspaces = joinedWorkspaces(
      context.workspacesOf(oldId),
      (await hostWorkspaceIds(oldId)).map((id) => ({ id }))
    )
    let isMerged = false
    await mutateStoredHosts(async (hosts) => {
      isMerged = isAsAsked(await withoutOtherSignIns(hosts))
      return isMerged ? merged(hosts, asked, workspaces) : hosts
    })
    if (isMerged) {
      // What is left is gone on with whenever Home shows.
      await moveData(asked.kept.hostId, context).catch(() => undefined)
    }
    return isMerged
  })
}

/** Goes on moving what merges have left. Merges nothing by itself. */
export function resumeHostMerges(context: MergeContext): Promise<void> {
  return inTurn(async () => {
    for (const { id, merging } of await readStoredHostProfilesForMutation()) {
      if (merging) {
        await moveData(id, context).catch(() => undefined)
      }
    }
  })
}
