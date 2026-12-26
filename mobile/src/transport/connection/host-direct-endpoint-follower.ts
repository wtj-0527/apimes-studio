import {
  PAIRING_GET_DIRECT_ENDPOINTS_METHOD,
  PairingGetDirectEndpointsResultSchema
} from '../../../../src/shared/remote-runtime/pairing/pairing-direct-endpoints-contract'
import {
  directEndpointCandidates,
  directEndpointListedByHost,
  type HostDirectEndpointFields
} from '../../host-catalog/host-direct-endpoint-refresh'
import {
  adoptHostDirectEndpoint,
  markHostDirectEndpointListed
} from '../../host-catalog/host-direct-endpoint-persistence'
import { peekHosts } from '../../host-catalog/host-store'
import { isPairingRelayRpcUnavailable } from '../../pairing/pairing-relay-rpc-unavailable'
import { isUnreachableFromPhone } from './undialable-direct-endpoint'
import {
  directPathForEndpoint,
  openAuthenticatedDirectEndpoint
} from '../relay/mobile-direct-endpoint-probe'
import { directProbeTimeoutMsForEndpoint } from '../relay/mobile-direct-return-probe'
import { bindDeferredRpcOperation, defineRpcOperation } from '../rpc/rpc-operation'
import { rpcResultVariant } from '../rpc/rpc-operation-result-reader'
import type { RpcClient } from '../rpc/rpc-client-contract'
import type { MobileConnectionPath, StableLogicalRpcClient } from './stable-logical-rpc-client'

const pairingDirectEndpointsRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'pairing.direct-endpoints',
    method: PAIRING_GET_DIRECT_ENDPOINTS_METHOD,
    acceptance: 'require-result-or-throw',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('direct-endpoints', PairingGetDirectEndpointsResultSchema)
  })
)

// A round that moved nothing (misses, or the saved endpoint answered) is not redialed on every focus.
const FAILED_REPLACEMENT_RETRY_MS = 60_000
// Each miss costs a full probe timeout; the next read continues where this one stopped.
const MAX_REPLACEMENT_DIALS_PER_READ = 3
const LAN_PROBE_TIMEOUT_MS = 1_800

export type HostDirectEndpointFollower = {
  /** The saved direct endpoint, moved once the desktop's replacement answered from this phone. */
  directEndpoint(): string
  savedDirectEndpoint(): HostDirectEndpointFields
  onConnected(): void
  onNetworkMoved(): void
  refresh(): void
  /** Abort a verification dial in flight; the next foreground refresh tries again. */
  cancel(): void
  stop(): void
}

function directProbeCandidates(
  saved: HostDirectEndpointFields,
  endpoints: readonly string[],
  options: {
    crossPaths: boolean
    localNetwork?: string | null
    managedPath?: MobileConnectionPath
  }
): readonly string[] {
  const ranked = directEndpointCandidates(saved, endpoints, options)
  const { managedPath } = options
  if (!managedPath) {
    return ranked
  }
  const candidates = !ranked.length && managedPath === 'p2p' ? [saved.endpoint] : ranked
  return candidates.filter(
    (endpoint) =>
      !isUnreachableFromPhone(endpoint) &&
      (managedPath !== 'tailscale' || directPathForEndpoint(endpoint) === 'lan')
  )
}

type HostDirectEndpointFollowerOptions = {
  client: StableLogicalRpcClient
  hostId: string
  saved: HostDirectEndpointFields
  openDirect: (endpoint: string) => RpcClient
  /** Background work can wait: the resume nudge asks again. */
  isForeground: () => boolean
  allowDirect?: boolean
  /** On Relay the saved endpoint may be down, so the desktop's other path is worth a dial. */
  onRelay: () => boolean
  preferLan?: { readNetwork: () => Promise<string | null>; log: (result: string) => void }
  now: () => number
}

// Keep discovery alive across route changes. Only an authenticated replacement can move a host-owned row.
export function createHostDirectEndpointFollower(
  args: HostDirectEndpointFollowerOptions
): HostDirectEndpointFollower {
  const { client, hostId } = args
  // The last settled host list is storage as of its read, until a write clears it; the opener's copy may be older.
  const settledRow = peekHosts()?.find((host) => host.id === hostId)
  const { endpoint, directEndpointOrigin } = settledRow ?? args.saved
  let saved: HostDirectEndpointFields = { endpoint, directEndpointOrigin }
  let syncedWithStorage = settledRow !== undefined
  const managed = args.preferLan
  let answered = false
  let nextReplacement = 0
  let missedAt: number | null = null
  let verifying: AbortController | null = null
  let stopped = false
  let unsupported = false
  let inFlight = false
  let requestedWhileInFlight = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const active = () =>
    args.allowDirect !== false &&
    !stopped &&
    args.isForeground() &&
    client.getState() === 'connected'
  const discovering = () =>
    args.onRelay() ||
    (managed !== undefined &&
      (client.getActivePath() === 'p2p' || client.getActivePath() === 'tailscale'))

  const adoptSaved = (fields: HostDirectEndpointFields | null): void => {
    if (fields) {
      saved = fields
    }
  }
  const tryReplacements = async (
    candidates: readonly string[],
    crossing: boolean
  ): Promise<void> => {
    const dials = Math.min(MAX_REPLACEMENT_DIALS_PER_READ, candidates.length)
    for (let dial = 0; dial < dials; dial++) {
      const index = nextReplacement % candidates.length
      const endpoint = candidates[index]
      if (!endpoint || !active() || (crossing && !discovering())) {
        return
      }
      const path = directPathForEndpoint(endpoint)
      const controller = new AbortController()
      verifying = controller
      const stale = () =>
        controller.signal.aborted ||
        !active() ||
        (crossing && !discovering()) ||
        (managed !== undefined &&
          crossing &&
          path === 'tailscale' &&
          client.getActivePath() === 'tailscale')
      const log = (result: string) => {
        if (path === 'lan') {
          managed?.log(result)
        }
      }
      log('attempt')
      const reached = await openAuthenticatedDirectEndpoint(
        () => args.openDirect(endpoint),
        managed && path === 'lan' && saved.directEndpointOrigin === 'host'
          ? LAN_PROBE_TIMEOUT_MS
          : directProbeTimeoutMsForEndpoint(endpoint),
        controller.signal,
        log
      )
      if (stale()) {
        reached?.close()
        log('superseded')
        return
      }
      if (!reached) {
        nextReplacement = index + 1
        continue
      }
      log('authenticated')
      if (managed && crossing) {
        try {
          await client.migrateTo(reached, path, undefined, stale)
        } catch {
          log('cutover deferred')
          return
        }
        log('adopted')
      } else {
        reached.close()
      }
      nextReplacement = 0
      missedAt = endpoint === saved.endpoint ? args.now() : null
      if (endpoint !== saved.endpoint) {
        adoptSaved(await adoptHostDirectEndpoint(hostId, saved.endpoint, endpoint))
      }
      return
    }
    missedAt = args.now()
  }
  const read = async (): Promise<void> => {
    let endpoints: readonly string[] = []
    if (!unsupported && saved.directEndpointOrigin !== 'manual') {
      const reply = await pairingDirectEndpointsRead.request(client, {})
      unsupported = isPairingRelayRpcUnavailable(reply)
      if (!unsupported) {
        endpoints = pairingDirectEndpointsRead.interpret(reply).endpoints
        if (!syncedWithStorage || directEndpointListedByHost(saved, endpoints)) {
          adoptSaved(await markHostDirectEndpointListed(hostId, endpoints))
          syncedWithStorage = true
        }
      }
    }
    answered = true
    if (missedAt !== null && args.now() - missedAt < FAILED_REPLACEMENT_RETRY_MS) {
      return
    }
    const crossing = discovering()
    const localNetwork = crossing ? await managed?.readNetwork().catch(() => null) : null
    const candidates = directProbeCandidates(saved, endpoints, {
      crossPaths: crossing,
      localNetwork,
      managedPath: managed && crossing ? client.getActivePath() : undefined
    })
    if (candidates.length) {
      await tryReplacements(candidates, crossing)
    }
  }
  const refresh = (): void => {
    clearTimeout(timer)
    if (!active()) {
      return
    }
    if (inFlight) {
      requestedWhileInFlight = true
      return
    }
    if (
      (unsupported || (answered && saved.directEndpointOrigin !== 'host')) &&
      !(managed && client.getActivePath() === 'p2p')
    ) {
      return
    }
    inFlight = true
    void read()
      .catch(() => {
        // Discovery is best effort on older or reconnecting hosts.
      })
      .finally(() => {
        inFlight = false
        verifying = null
        if (requestedWhileInFlight) {
          requestedWhileInFlight = false
          refresh()
        } else if (managed && active() && discovering()) {
          timer = setTimeout(refresh, FAILED_REPLACEMENT_RETRY_MS)
        }
      })
  }
  return {
    directEndpoint: () => saved.endpoint,
    savedDirectEndpoint: () => saved,
    onConnected() {
      // Keep an authenticated upgrade in progress across a Relay to P2P change.
      unsupported = false
      nextReplacement = 0
      refresh()
    },
    onNetworkMoved() {
      // A dial still in flight was on the old network: drop it, and let its miss throttle nothing.
      verifying?.abort()
      nextReplacement = 0
      missedAt = null
      if (discovering()) {
        refresh()
      }
    },
    refresh,
    cancel() {
      clearTimeout(timer)
      if (managed) {
        missedAt = null
        nextReplacement = 0
      }
      verifying?.abort()
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      verifying?.abort()
    }
  }
}
