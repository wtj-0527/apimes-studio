import { replaceEqualDeep } from '@tanstack/react-query'
import { reinstalledAs } from '../../../../src/shared/apimes/same-computer'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import type { ListedComputer } from '../../../../src/shared/connector-computer-contract'
import { dropSharedHostListLoad } from '../../host-catalog/host-list-load-sharing'
import { isLeftover, loadStoredHostProfiles } from '../../host-catalog/host-metadata-store'
import { keepHostApart, learnInstallMarks } from '../../host-catalog/host-install-marks'
import {
  loadHostCatalog,
  loadKeptHosts,
  resolvePairingHostIdentity,
  savePairedHost
} from '../../host-catalog/host-store'
import { keepReinstalledPins } from '../../home/bots/home-bot-pins'
import type { PairingOffer } from '../../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { RelayPairedPhoneLimitError } from '../../pairing/pairing-relay-rpc-unavailable'
import { startPreProfilePairing } from '../../pairing/pre-profile-pairing-coordinator'
import { isScanRunning, subscribeRunningScans } from '../../pairing/running-scans'
import { phoneAccount, type PhoneAccount } from '../phone-account'
import { computersServiceUrl } from '../sign-in-service-url'
import { isHostOnline } from './computers-to-connect'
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

/** The host a listed computer was before its data was wiped. */
export type EarlierHost = {
  hostId: string
  name: string
  installationId?: string
  /** Only alike by name and system, so the person decides. */
  unsure?: true
}

type OnHost = (hostId: string) => Promise<void>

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
    again?: boolean,
    /** Goes on as this host, which stays as it is until the computer has let this phone in. */
    earlier?: EarlierHost | null
  ) => Promise<OpenResult>
  /** The offline host this listed computer was, or null when it is new here. */
  earlier: (
    computer: ListedComputer,
    isConnected: (hostId: string) => boolean
  ) => Promise<EarlierHost | null>
  /** Never asks again whether these two are one. */
  keepApart: (computer: ListedComputer, hostId: string) => Promise<void>
  /** Forgets the pairing of a computer the sign-in opened that no longer takes this phone: listed by the
   *  account, a tap there asks it afresh. `isRefused` is asked again right before. `byComputer`: it said
   *  so itself, which counts even while the list can't be had. */
  forgetRefused: (hostId: string, isRefused: () => boolean, byComputer?: boolean) => Promise<void>
  /** Runs while the app does. Returns its stop. */
  start: (removeHost: OnHost, forgetPairing: OnHost) => () => void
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
  keepApart: async () => {},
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

  async function earlier(
    computer: ListedComputer,
    isConnected: (hostId: string) => boolean
  ): Promise<EarlierHost | null> {
    const isOnline = (host: { id: string; publicKeyB64: string }) =>
      isHostOnline(host, state.computers, isConnected)
    const same = reinstalledAs(computer, await loadKeptHosts(), isOnline)
    if (same) {
      return { hostId: same.id, name: same.name, installationId: same.lastKnownInstallationId }
    }
    const alike = (await loadHostCatalog()).filter(
      (host) =>
        host.lastKnownHostPlatform === computer.platform &&
        (host.lastKnownMachineName ?? host.name) === computer.name
    )
    const [host] = alike
    if (
      alike.length !== 1 ||
      !host ||
      isOnline(host) ||
      // Two marks that differ are two computers, and equal ones ran side by side.
      (host.installMark && computer.installMark) ||
      host.apartFrom?.includes(computer.publicKey)
    ) {
      return null
    }
    return {
      hostId: host.id,
      name: host.name,
      installationId: host.lastKnownInstallationId,
      unsure: true
    }
  }

  async function pair(
    computer: ListedComputer,
    openedBy: string,
    signal: AbortSignal,
    onAsked?: OnAsked,
    again = false,
    earlier: EarlierHost | null = null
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
      const attempt = startPreProfilePairing({
        offer,
        timeoutMs: PAIRING_TIMEOUT_MS,
        openedBy,
        dependencies: earlier
          ? {
              resolveHostIdentity: (key, newId, by) =>
                resolvePairingHostIdentity(key, newId, by, earlier.hostId),
              savePairedHost: (host, options) =>
                savePairedHost(host, { ...options, isReinstalled: true })
            }
          : undefined
      })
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
        if (earlier?.installationId && now.hostId === earlier.hostId) {
          await keepReinstalledPins(now.hostId, earlier.installationId)
        }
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
    again?: boolean,
    earlier?: EarlierHost | null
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
      .then(() => pair(computer, by, stop.signal, onAsked, again, earlier))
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
    keepApart: ({ publicKey }, hostId) => keepHostApart(hostId, publicKey),
    open,
    forgetRefused,
    start: (remove, forget) => {
      removeHost = remove
      forgetPairing = forget
      follow()
      const stops = [account.subscribe(follow), subscribeRunningScans(followScan)]
      return () => stops.forEach((stop) => stop())
    }
  }
}

export const phoneComputers = computersServiceUrl
  ? createPhoneComputers(phoneAccount, computersServiceUrl)
  : OFF
