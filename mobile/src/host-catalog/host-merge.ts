import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { moveHomeBotPins } from '../home/bots/home-bot-pins'
import {
  copyHostPageStorage,
  hostWorkspaceIds
} from '../mobile-web-shell/page-storage/copy-host-page-storage'
import { mutateStoredHosts } from './host-list-mutation-queue'
import { withPersonalName } from './host-name-identity'
import type { StoredHostProfile } from './host-profile'
import { loadKeptHosts } from './host-store'

/** What a merge asks of the app each time it goes on. */
export type MergeContext = {
  /** `wait`: nothing can be told now. `apart`: not one computer, or its old entry is in use after all. */
  check: (kept: StoredHostProfile, old: StoredHostProfile) => 'same' | 'wait' | 'apart'
  /** The workspaces this phone last saw on a host. */
  workspacesOf: (hostId: string) => readonly FormerWorkspace[]
  remove: (hostId: string) => Promise<void>
}
type FormerWorkspace = NonNullable<StoredHostProfile['formerWorkspaces']>[number]
/** Two hosts as they were when their person was asked. */
export type HostPair = {
  kept: { hostId: string; publicKey: string }
  old: { hostId: string; publicKey: string }
}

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

function edit(hostId: string, change: (host: StoredHostProfile) => StoredHostProfile) {
  return mutateStoredHosts((hosts) =>
    hosts.some(({ id }) => id === hostId)
      ? hosts.map((host) => (host.id === hostId ? change(host) : host))
      : hosts
  )
}

const done = (hostId: string) => edit(hostId, ({ merging: _merging, ...host }) => host)

/** Reads both anew each time: what was true when a merge began may not be now. */
async function pairNow(hostId: string, { check }: MergeContext) {
  const hosts = await loadKeptHosts()
  const kept = hosts.find(({ id }) => id === hostId)
  const { merging } = kept ?? {}
  const old = hosts.find(({ id }) => id === merging?.hostId)
  if (!kept || !merging || !old) {
    return { hosts, verdict: 'gone' as const }
  }
  const isAsAsked = kept.publicKeyB64 === merging.publicKey && old.publicKeyB64 === merging.oldKey
  return { hosts, kept, old, verdict: isAsAsked ? check(kept, old) : ('apart' as const) }
}

/** Whether the two are one now. Undecided ones stay as they are, to go on later. */
async function finish(hostId: string, context: MergeContext): Promise<boolean> {
  const { hosts, old, verdict } = await pairNow(hostId, context)
  if (verdict !== 'same') {
    if (verdict !== 'wait') {
      await done(hostId)
    }
    return verdict === 'gone'
  }
  const oldId = old.id
  await copyHostPageStorage(oldId, hostId)
  const local = `${hostId}\n${LOCAL_EXECUTION_HOST_ID}`
  const install = old.lastKnownInstallationId
  // Another host may reach that same installation, whose pins these then are too.
  const isOwnInstall =
    install && !hosts.some((host) => host !== old && host.lastKnownInstallationId === install)
  await moveHomeBotPins(
    new Map([
      [`${oldId}\n${LOCAL_EXECUTION_HOST_ID}`, local],
      ...(isOwnInstall ? [[`install:${install}`, local] as const] : [])
    ])
  )
  const { moveHostShares } = await import('../incoming-share/move-host-shares')
  await moveHostShares(oldId, hostId)
  const { copyDownloads } = await import('../platform/downloads/download-results')
  await copyDownloads(oldId, hostId)
  const workspaces = joinedWorkspaces(
    context.workspacesOf(oldId),
    (await hostWorkspaceIds(oldId)).map((id) => ({ id })),
    old.formerWorkspaces
  )
  // Copying takes a while, in which the old one may have come back.
  if ((await pairNow(hostId, context)).verdict !== 'same') {
    return finish(hostId, context)
  }
  await mutateStoredHosts((all) =>
    all.map((host) => {
      if (host.id !== hostId) {
        return host
      }
      const named =
        host.personalName === undefined && old.personalName !== undefined
          ? withPersonalName(host, old.personalName, all)
          : host
      return {
        ...named,
        mergedFrom: union(host.mergedFrom, [oldId], old.mergedFrom),
        formerKeys: union(host.formerKeys, [old.publicKeyB64], old.formerKeys),
        formerWorkspaces: joinedWorkspaces(host.formerWorkspaces, workspaces),
        apartFrom: union(host.apartFrom, old.apartFrom)
      }
    })
  )
  // Last: until here a failure leaves both, and it is tried again.
  await context.remove(oldId)
  await done(hostId)
  return true
}

let running: Promise<unknown> = Promise.resolve()
const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
  const run = running.then(task)
  running = run.catch(() => undefined)
  return run
}

/** Moves an old host's name, drafts and pins to the host that connects, then takes the old one off.
 *  False when the two are no longer what their person was asked about, and nothing changed. */
export function mergeHosts({ kept, old }: HostPair, context: MergeContext): Promise<boolean> {
  return inTurn(async () => {
    const merging = { hostId: old.hostId, publicKey: kept.publicKey, oldKey: old.publicKey }
    const hosts = await loadKeptHosts()
    const [now, was] = [kept, old].map(({ hostId, publicKey }) =>
      hosts.find(({ id, publicKeyB64 }) => id === hostId && publicKeyB64 === publicKey)
    )
    if (!now || !was || context.check(now, was) !== 'same') {
      return false
    }
    await edit(kept.hostId, (host) => ({ ...host, merging }))
    return finish(kept.hostId, context)
  })
}

/** Goes on with merges that were broken off, as far as each still holds. */
export function resumeHostMerges(context: MergeContext): Promise<void> {
  return inTurn(async () => {
    for (const { id, merging } of await loadKeptHosts()) {
      if (merging) {
        await finish(id, context).catch(() => undefined)
      }
    }
  })
}
