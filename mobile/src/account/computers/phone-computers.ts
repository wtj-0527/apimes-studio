import { replaceEqualDeep } from '@tanstack/react-query'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { dropSharedHostListLoad } from '../../host-catalog/host-list-load-sharing'
import { isLeftover, loadStoredHostProfiles } from '../../host-catalog/host-metadata-store'
import {
  areApart,
  keepHostApart,
  learnConnectedHosts,
  learnListedComputers
} from '../../host-catalog/host-install-marks'
import {
  mergeHosts,
  resumeHostMerges,
  type HostPair,
  type MergeContext
} from '../../host-catalog/host-merge'
import type { StoredHostProfile } from '../../host-catalog/host-profile'
import { loadHostCatalog, loadKeptHosts } from '../../host-catalog/host-store'
import type { PairingOffer } from '../../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { RelayPairedPhoneLimitError } from '../../pairing/pairing-relay-rpc-unavailable'
import { startPreProfilePairing } from '../../pairing/pre-profile-pairing-coordinator'
import { isScanRunning, subscribeRunningScans } from '../../pairing/running-scans'
import { phoneAccount, type PhoneAccount } from '../phone-account'
import { computersServiceUrl } from '../sign-in-service-url'
import { askForCode, listComputers, type KeptAsk, type OpenRefusal } from './computers-service'

const PAIRING_TIMEOUT_MS = 25_000

export type PhoneComputersState = {
  /** The account's computers as this sign-in last had them. */
  computers: readonly ListedComputer[]
  /** Only `listed` with no computers means there are none. */
  list: 'unknown' | 'listed' | 'unreachable'
}

export type OpenResult = { status: 'opened'; hostId: string } | { status: OpenRefusal }

type Opened = Extract<OpenResult, { status: 'opened' }>
export type KnownHost = Opened & { bySignIn: boolean }

/** A host that connects and an offline one that may be the same computer, which its person decides. */
export type SameQuestion = HostPair & { kept: { name: string }; old: { name: string } }
/** What Home sees of the hosts right now. `isAway`: tried, and not reached. */
export type HostsSeen = { isConnected: IsHost; isAway: IsHost } & Pick<MergeContext, 'workspacesOf'>

type OnHost = (hostId: string) => Promise<void>
type OnMerged = (hostId: string) => Promise<void>
type IsHost = (hostId: string) => boolean

/** The digits a computer shows while its person decides; null once it has answered. `allowed`: that
 *  person said yes a moment ago, so the computer should not ask them again. */
export type OnAsked = (digits: string | null, allowed?: boolean) => void

export type PhoneComputers = {
  /** The same object until something changes. */
  getState: () => PhoneComputersState
  subscribe: (listener: () => void) => () => void
  refresh: () => Promise<void>
  /** The account's computer with this key, read anew; null when the list doesn't have it. */
  find: (publicKey: string) => Promise<ListedComputer | null>
  /** The host this computer already is on this phone, paired by code or opened before. */
  known: (computer: ListedComputer) => Promise<KnownHost | null>
  /** Makes a listed computer one of this phone's hosts. */
  open: (
    computer: ListedComputer,
    signal: AbortSignal,
    onAsked?: OnAsked,
    /** The computer no longer takes the pairing this phone has, so it is asked again. */
    again?: boolean
  ) => Promise<OpenResult>
  /** The first two hosts here that may be one computer. */
  sameQuestion: (seen: HostsSeen) => Promise<SameQuestion | null>
  /** Never asks again whether these two are one. */
  keepApart: (question: SameQuestion) => Promise<void>
  /** Moves the old host's name, drafts and pins to the one that connects and takes the old one off.
   *  False, with both kept, once anything asked about has changed. */
  merge: (question: SameQuestion, seen: HostsSeen) => Promise<boolean>
  /** Goes on with merges that were broken off, under the same conditions. */
  resumeMerges: (seen: HostsSeen) => Promise<void>
  /** Forgets the pairing of a computer the sign-in opened that no longer takes this phone: listed by the
   *  account, a tap there asks it afresh. `isRefused` is asked again right before. `byComputer`: it said
   *  so itself, which counts even while the list can't be had. */
  forgetRefused: (hostId: string, isRefused: () => boolean, byComputer?: boolean) => Promise<void>
  /** Runs while the app does. Returns its stop. */
  start: (removeHost: OnHost, forgetPairing: OnHost, removeMerged?: OnMerged) => () => void
}

const UNKNOWN: PhoneComputersState = { computers: [], list: 'unknown' }

const OFF: PhoneComputers = {
  getState: () => UNKNOWN,
  subscribe: () => () => {},
  refresh: async () => {},
  find: async () => null,
  known: async () => null,
  open: async () => ({ status: 'failed' }),
  sameQuestion: async () => null,
  keepApart: async () => {},
  merge: async () => false,
  resumeMerges: async () => {},
  forgetRefused: async () => {},
  start: () => () => {}
}

const systemName = (host: StoredHostProfile) => host.lastKnownMachineName ?? host.name

/** The one other host with this one's mark, or its name and system where one has no mark. */
function onlyAlike(
  host: StoredHostProfile,
  hosts: readonly StoredHostProfile[]
): StoredHostProfile | null {
  const others = hosts.filter((one) => one !== host && !areApart(one, host))
  const marked = others.filter((one) => one.installMark && one.installMark === host.installMark)
  const alike =
    marked.length > 0
      ? marked
      : others.filter(
          (one) =>
            !(one.installMark && host.installMark) &&
            host.lastKnownHostPlatform !== undefined &&
            one.lastKnownHostPlatform === host.lastKnownHostPlatform &&
            systemName(one) === systemName(host)
        )
  return alike.length === 1 && !alike[0]!.userDisconnected ? alike[0]! : null
}

const opened = ({ hostId }: KnownHost): Opened => ({ status: 'opened', hostId })

export function createPhoneComputers(account: PhoneAccount, serviceUrl: string): PhoneComputers {
  const listeners = createListenerSet()
  let state = UNKNOWN
  let signIn: string | null | undefined
  let opening: AbortController | null = null
  let refreshing: Promise<void> | null = null
  let removeHost: OnHost = async () => {}
  let forgetPairing: OnHost = async () => {}
  let removeMerged: OnMerged = () => Promise.reject(new Error('not started'))
  let forgetting: Promise<void> = Promise.resolve()
  // By computer: a request outlives the tap that made it, so the next tap shows the same digits.
  const asks = new Map<string, { ask: KeptAsk | null }>()

  function show(next: PhoneComputersState): void {
    // Screens read the list on a timer; the same answer redraws nothing.
    const shown = replaceEqualDeep(state, next)
    if (shown !== state) {
      state = shown
      listeners.notify()
    }
  }

  /** Only housekeeping: they already count as not there. */
  async function removeLeftovers(): Promise<void> {
    const hosts = (await loadStoredHostProfiles()) ?? []
    // Asked after the list, so any other sign-in in it is over for good.
    const current = account.signInKey()
    if (current !== undefined) {
      // Together, so one that is slow keeps no other's connection open.
      await Promise.allSettled(
        hosts.filter((host) => isLeftover(host, hosts, current)).map(({ id }) => removeHost(id))
      )
    }
  }

  /** At start and whenever the account changes. */
  function follow(): void {
    const current = account.signInKey()
    if (current === signIn) {
      return
    }
    signIn = current
    opening?.abort()
    asks.clear()
    // One still running answers for the sign-in before.
    refreshing = null
    dropSharedHostListLoad()
    show(UNKNOWN)
    void removeLeftovers().catch(() => {})
  }

  /** A scan goes first. It may also have made what the sign-in had opened a leftover. */
  function followScan(): void {
    if (isScanRunning()) {
      opening?.abort()
    } else {
      void removeLeftovers().catch(() => {})
    }
  }

  function refresh(): Promise<void> {
    const askedBy = signIn
    refreshing ??= listComputers(serviceUrl, account)
      .then(async (computers) => {
        if (computers && askedBy === signIn) {
          // First, so nobody is asked about two that this list tells apart.
          await learnListedComputers(computers).catch(() => {})
        }
        if (askedBy && askedBy === signIn) {
          show(computers ? { computers, list: 'listed' } : { ...state, list: 'unreachable' })
        }
      })
      .finally(() => {
        refreshing = null
      })
    return refreshing
  }

  async function known({ publicKey }: ListedComputer): Promise<KnownHost | null> {
    const host = (await loadHostCatalog()).find((one) => one.publicKeyB64 === publicKey)
    return host
      ? { status: 'opened', hostId: host.id, bySignIn: host.openedBy !== undefined }
      : null
  }

  const isListedOnline = ({ publicKeyB64 }: StoredHostProfile) =>
    state.computers.some(({ publicKey, online }) => online && publicKey === publicKeyB64)

  /** What the account and the connections say of two hosts now. */
  function checkPair(
    { isConnected, isAway }: HostsSeen,
    kept: StoredHostProfile,
    old: StoredHostProfile
  ): 'same' | 'wait' | 'apart' {
    const listed = (host: StoredHostProfile) =>
      state.computers.find(({ publicKey }) => publicKey === host.publicKeyB64)
    if (
      areApart(kept, old) ||
      listed(kept)?.copied ||
      listed(old)?.copied ||
      isListedOnline(old) ||
      isConnected(old.id)
    ) {
      return 'apart'
    }
    // Signed in, the account may know the two for copies of one machine.
    const isTold = account.signInKey() === null || state.list === 'listed'
    return isTold && isConnected(kept.id) && isAway(old.id) ? 'same' : 'wait'
  }

  const mergeContext = (seen: HostsSeen): MergeContext => ({
    check: (kept, old) => checkPair(seen, kept, old),
    workspacesOf: seen.workspacesOf,
    remove: removeMerged
  })

  async function sameQuestion(seen: HostsSeen): Promise<SameQuestion | null> {
    const connected = (await loadKeptHosts()).filter(({ id }) => seen.isConnected(id))
    await learnConnectedHosts(connected.map(({ id }) => id))
    const hosts = await loadKeptHosts()
    const asked = ({ id, publicKeyB64, name }: StoredHostProfile) => ({
      hostId: id,
      publicKey: publicKeyB64,
      name
    })
    for (const kept of hosts) {
      const old = kept.merging ? null : onlyAlike(kept, hosts)
      if (old && checkPair(seen, kept, old) === 'same') {
        return { kept: asked(kept), old: asked(old) }
      }
    }
    return null
  }

  async function merge(question: SameQuestion, seen: HostsSeen): Promise<boolean> {
    // The answer may come long after the list it was asked on.
    await refresh()
    return mergeHosts(question, mergeContext(seen))
  }

  async function pair(
    computer: ListedComputer,
    openedBy: string,
    signal: AbortSignal,
    onAsked?: OnAsked,
    again = false
  ): Promise<OpenResult> {
    const { computerId, publicKey } = computer
    const before = await known(computer)
    if (before && !again) {
      return opened(before)
    }
    const kept = asks.get(computerId) ?? { ask: null }
    asks.set(computerId, kept)
    // A code for any other key is not from the computer that was tapped.
    const isFrom = (offer: PairingOffer) => offer.publicKeyB64 === publicKey && !!offer.relay
    const askComputer = (allowed: boolean) =>
      askForCode(
        serviceUrl,
        account,
        computerId,
        signal,
        (digits) => onAsked?.(digits, allowed),
        kept
      )
    const offer = await askComputer(false)
    if (typeof offer === 'string') {
      return { status: offer }
    }
    onAsked?.(null)
    const first = await pairWith(offer)
    if (first.status !== 'failed' || !isFrom(offer) || signal.aborted || isScanRunning()) {
      return first
    }
    // The person already said yes, so a code that didn't work is replaced without another tap.
    const another = await askComputer(true)
    if (typeof another === 'string') {
      return { status: another }
    }
    onAsked?.(null)
    return pairWith(another)

    async function pairWith(offer: PairingOffer): Promise<OpenResult> {
      if (!isFrom(offer)) {
        return { status: 'failed' }
      }
      if (signal.aborted || isScanRunning()) {
        return { status: signal.aborted ? 'cancelled' : 'failed' }
      }
      const attempt = startPreProfilePairing({ offer, timeoutMs: PAIRING_TIMEOUT_MS, openedBy })
      signal.addEventListener('abort', attempt.dispose)
      const problem = await attempt.result.then(
        () => null,
        (error: unknown) =>
          error instanceof RelayPairedPhoneLimitError
            ? ('phones-full' as const)
            : ('failed' as const)
      )
      // Asked of the list, as one paired by code meanwhile stays that. What the computer refused before
      // is still in it unchanged, and proves nothing.
      const now = await known(computer)
      if (now && !(problem && before?.bySignIn === now.bySignIn)) {
        return opened(now)
      }
      return { status: signal.aborted ? 'cancelled' : (problem ?? 'failed') }
    }
  }

  /** One at a time: a newer tap ends the one before. */
  async function open(
    computer: ListedComputer,
    signal: AbortSignal,
    onAsked?: OnAsked,
    again?: boolean
  ): Promise<OpenResult> {
    const by = account.signInKey()
    if (!by) {
      return { status: 'signed-out' }
    }
    opening?.abort()
    const stop = new AbortController()
    opening = stop
    signal.addEventListener('abort', () => stop.abort())
    if (signal.aborted) {
      stop.abort()
    }
    const end = await forgetting
      .then(() => pair(computer, by, stop.signal, onAsked, again))
      .catch((): OpenResult => ({ status: 'failed' }))
    if (opening === stop) {
      opening = null
    }
    if (account.signInKey() !== by) {
      return { status: 'signed-out' }
    }
    return stop.signal.aborted ? { status: 'cancelled' } : end
  }

  function forgetRefused(
    hostId: string,
    isRefused: () => boolean,
    byComputer = false
  ): Promise<void> {
    forgetting = forgetting
      .then(async () => {
        const by = signIn
        const host = (await loadHostCatalog()).find(({ id }) => id === hostId)
        if (!by || host?.openedBy !== by) {
          return
        }
        const isListed = (await find(host.publicKeyB64)) !== null
        if (!isListed && !(byComputer && state.list === 'unreachable')) {
          return
        }
        if (signIn === by && !opening && !isScanRunning() && isRefused()) {
          await forgetPairing(hostId)
        }
      })
      .catch(() => {})
    return forgetting
  }

  async function find(publicKey: string): Promise<ListedComputer | null> {
    await refresh()
    return state.list === 'listed'
      ? (state.computers.find((computer) => computer.publicKey === publicKey) ?? null)
      : null
  }

  return {
    getState: () => state,
    subscribe: listeners.subscribe,
    refresh,
    find,
    known,
    sameQuestion,
    keepApart: ({ kept, old }) => keepHostApart(old.hostId, kept.publicKey),
    merge,
    resumeMerges: (seen) => resumeHostMerges(mergeContext(seen)),
    open,
    forgetRefused,
    start: (remove, forget, merged = removeMerged) => {
      removeHost = remove
      forgetPairing = forget
      removeMerged = merged
      follow()
      const stops = [account.subscribe(follow), subscribeRunningScans(followScan)]
      return () => stops.forEach((stop) => stop())
    }
  }
}

export const phoneComputers = computersServiceUrl
  ? createPhoneComputers(phoneAccount, computersServiceUrl)
  : OFF
