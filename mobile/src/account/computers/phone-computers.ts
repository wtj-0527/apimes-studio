import { replaceEqualDeep } from '@tanstack/react-query'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { dropSharedHostListLoad } from '../../host-catalog/host-list-load-sharing'
import { isLeftover, loadStoredHostProfiles } from '../../host-catalog/host-metadata-store'
import {
  keepHostApart,
  learnConnectedHosts,
  learnListedComputers
} from '../../host-catalog/host-install-marks'
import { mergeHosts, resumeHostMerges, type MergeContext } from '../../host-catalog/host-merge'
import { mayBeSame, type HostFacts, type HostPair } from '../../host-catalog/same-host'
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
/** What Home sees of the hosts right now. */
export type HostsSeen = Pick<HostFacts, 'isConnected' | 'isAway'> &
  Pick<MergeContext, 'workspacesOf'>

type OnHost = (hostId: string) => Promise<void>
type OnMerged = (hostId: string) => Promise<void>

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
  /** Gives the one that connects the old host's name, pinned bots, shares and downloads and takes the
   *  old one off, whose drafts Home then lists.
   *  False, with both kept, once anything asked about has changed. */
  merge: (question: SameQuestion, seen: HostsSeen) => Promise<boolean>
  /** Goes on moving what a merge that was broken off has left. */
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

  const factsOf = ({ isConnected, isAway }: HostsSeen): HostFacts => {
    const current = account.signInKey()
    // `state` is of the sign-in last followed.
    const isListed = state.list === 'listed' && current === signIn
    // Signed in, the account may know two for copies of one machine.
    const listed = current === null ? [] : isListed ? state.computers : null
    return { isConnected, isAway, signIn: current, listed }
  }

  const mergeContext = (seen: HostsSeen): MergeContext => ({
    refresh,
    facts: () => factsOf(seen),
    workspacesOf: seen.workspacesOf,
    remove: removeMerged
  })

  async function sameQuestion(seen: HostsSeen): Promise<SameQuestion | null> {
    const connected = (await loadKeptHosts()).filter(({ id }) => seen.isConnected(id))
    await learnConnectedHosts(connected.map(({ id }) => id))
    const hosts = await loadKeptHosts()
    const named = <T extends { hostId: string }>(one: T) => ({
      ...one,
      name: hosts.find(({ id }) => id === one.hostId)!.name
    })
    for (const { id } of hosts) {
      const pair = mayBeSame(hosts, id, factsOf(seen))
      if (pair) {
        return { ...pair, kept: named(pair.kept), old: named(pair.old) }
      }
    }
    return null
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
    merge: (question, seen) => mergeHosts(question, mergeContext(seen)),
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
