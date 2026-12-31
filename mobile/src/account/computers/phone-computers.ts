import { replaceEqualDeep } from '@tanstack/react-query'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { dropSharedHostListLoad } from '../../host-catalog/host-list-load-sharing'
import { isLeftover, loadStoredHostProfiles } from '../../host-catalog/host-metadata-store'
import { keepHostApart, learnInstallMarks } from '../../host-catalog/host-install-marks'
import { mergeHosts, resumeHostMerges } from '../../host-catalog/host-merge'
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

/** An offline host that may be the same computer as one that connects, which its person decides. */
export type EarlierHost = { hostId: string; name: string }
/** Two hosts on this phone that may be one computer. */
export type SameQuestion = { hostId: string; publicKey: string; earlier: EarlierHost }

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
  /** The offline host this computer may have been before its data was wiped, or null. */
  earlier: (computer: ListedComputer, isConnected: IsHost) => Promise<EarlierHost | null>
  /** The first two hosts here that may be one computer. `isAway`: tried, and not reached. */
  sameQuestion: (isConnected: IsHost, isAway: IsHost) => Promise<SameQuestion | null>
  /** Never asks again whether these two are one. */
  keepApart: (computer: Pick<ListedComputer, 'publicKey'>, hostId: string) => Promise<void>
  /** Moves the old host's name, drafts and pins to the one that connects and takes the old one off.
   *  Broken off, both stay and it goes on by itself later. */
  merge: (hostId: string, earlier: EarlierHost) => Promise<void>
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
  earlier: async () => null,
  sameQuestion: async () => null,
  keepApart: async () => {},
  merge: async () => {},
  forgetRefused: async () => {},
  start: () => () => {}
}

type Described = { publicKey: string; name: string; platform?: string; installMark?: string }

const systemName = (host: StoredHostProfile) => host.lastKnownMachineName ?? host.name

/** The one old host that has this computer's mark, or its name and system where one has no mark. */
function onlyAlike(
  computer: Described,
  hosts: readonly StoredHostProfile[],
  isAway: (host: StoredHostProfile) => boolean
): EarlierHost | null {
  const own = hosts.find((host) => host.publicKeyB64 === computer.publicKey)
  const others = hosts.filter(
    (host) =>
      host !== own &&
      !host.apartFrom?.includes(computer.publicKey) &&
      !own?.apartFrom?.includes(host.publicKeyB64)
  )
  const marked = others.filter(
    (host) => host.installMark && host.installMark === computer.installMark
  )
  const alike =
    marked.length > 0
      ? marked
      : others.filter(
          (host) =>
            !(host.installMark && computer.installMark) &&
            computer.platform !== undefined &&
            host.lastKnownHostPlatform === computer.platform &&
            systemName(host) === computer.name
        )
  const [host] = alike
  return host && alike.length === 1 && !host.userDisconnected && isAway(host)
    ? { hostId: host.id, name: host.name }
    : null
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
      .then((computers) => {
        if (askedBy && askedBy === signIn) {
          show(computers ? { computers, list: 'listed' } : { ...state, list: 'unreachable' })
          void learnInstallMarks(computers ?? []).catch(() => {})
          void resumeHostMerges(removeMerged).catch(() => {})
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

  async function earlier(
    computer: ListedComputer,
    isConnected: IsHost
  ): Promise<EarlierHost | null> {
    return onlyAlike(
      computer,
      await loadKeptHosts(),
      (host) => !isConnected(host.id) && !isListedOnline(host)
    )
  }

  async function sameQuestion(isConnected: IsHost, isAway: IsHost): Promise<SameQuestion | null> {
    const hosts = await loadKeptHosts()
    for (const host of hosts.filter(({ id }) => isConnected(id))) {
      const found = onlyAlike(
        {
          publicKey: host.publicKeyB64,
          name: systemName(host),
          platform: host.lastKnownHostPlatform,
          installMark: host.installMark
        },
        hosts,
        (one) => isAway(one.id) && !isListedOnline(one)
      )
      if (found) {
        return { hostId: host.id, publicKey: host.publicKeyB64, earlier: found }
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
    earlier,
    sameQuestion,
    keepApart: ({ publicKey }, hostId) => keepHostApart(hostId, publicKey),
    merge: (hostId, old) => mergeHosts(hostId, old.hostId, removeMerged),
    open,
    forgetRefused,
    start: (remove, forget, merged = removeMerged) => {
      removeHost = remove
      forgetPairing = forget
      removeMerged = merged
      void resumeHostMerges(removeMerged).catch(() => {})
      follow()
      const stops = [account.subscribe(follow), subscribeRunningScans(followScan)]
      return () => stops.forEach((stop) => stop())
    }
  }
}

export const phoneComputers = computersServiceUrl
  ? createPhoneComputers(phoneAccount, computersServiceUrl)
  : OFF
