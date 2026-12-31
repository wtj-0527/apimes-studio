import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { moveHomeBotPins } from '../home/bots/home-bot-pins'
import { copyHostPageStorage } from '../mobile-web-shell/page-storage/copy-host-page-storage'
import { mutateStoredHosts } from './host-list-mutation-queue'
import { withPersonalName } from './host-name-identity'
import type { StoredHostProfile } from './host-profile'
import { loadKeptHosts } from './host-store'

type RemoveMerged = (hostId: string) => Promise<void>

const union = (...lists: (readonly string[] | undefined)[]) => [
  ...new Set(lists.flatMap((list) => list ?? []))
]

function edit(hostId: string, change: (host: StoredHostProfile) => StoredHostProfile) {
  return mutateStoredHosts((hosts) =>
    hosts.some(({ id }) => id === hostId)
      ? hosts.map((host) => (host.id === hostId ? change(host) : host))
      : hosts
  )
}

const done = (hostId: string) => edit(hostId, ({ merging: _merging, ...host }) => host)

async function finish(hostId: string, oldId: string, remove: RemoveMerged): Promise<void> {
  const hosts = await loadKeptHosts()
  const old = hosts.find(({ id }) => id === oldId)
  const kept = hosts.find(({ id }) => id === hostId)
  if (!kept) {
    return
  }
  if (old) {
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
          apartFrom: union(host.apartFrom, old.apartFrom)
        }
      })
    )
    // Last: until here a failure leaves both, and it is tried again.
    await remove(oldId)
  }
  await done(hostId)
}

let running: Promise<unknown> = Promise.resolve()
const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
  const run = running.then(task)
  running = run.catch(() => undefined)
  return run
}

/** Moves an old host's name, drafts and pins to the host that connects, then takes the old one off. */
export function mergeHosts(hostId: string, oldId: string, remove: RemoveMerged): Promise<void> {
  return inTurn(async () => {
    await edit(hostId, (host) => ({ ...host, merging: oldId }))
    await finish(hostId, oldId, remove)
  })
}

/** Goes on with merges that were broken off. */
export function resumeHostMerges(remove: RemoveMerged): Promise<void> {
  return inTurn(async () => {
    for (const { id, merging } of await loadKeptHosts()) {
      if (merging) {
        await finish(id, merging, remove).catch(() => undefined)
      }
    }
  })
}
