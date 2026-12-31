import { expect, vi } from 'vitest'
import { pairingRelay } from './pairing-relay-fixture'
import { offerOf, type STUDIO } from './phone-account-cloud-fixture'

export type Asked = { reqId?: string; installReqId?: string }

/** A computer that takes the phone in. */
export async function answerPhone(
  publicKey: string,
  method: string,
  { reqId, installReqId }: Asked = {}
) {
  await computer.beforeAnswer(method, publicKey)
  const { inviteToken: _token, inviteExpiresAt: _expiry, ...relay } = pairingRelay()
  const installed = (id: string) => ({
    v: 1,
    reqId: id,
    authorizationMode: 'relay-basis',
    currentVersion: 1,
    resumeExpiresAt: Date.now() + 60 * 60_000
  })
  if (method === 'status.get') {
    computer.pairings += 1
    return { ok: true, result: { capabilities: [] } }
  }
  if (reqId) {
    computer.installs.set(reqId, installed(reqId))
    return { ok: true, result: computer.installs.get(reqId) }
  }
  const result = computer.installs.get(installReqId ?? '')
  const installStatus = result
    ? { v: 1, reqId: installReqId, state: 'committed', result }
    : { v: 1, reqId: installReqId, state: 'not-found' }
  return { ok: true, result: { v: 1, relay, installStatus } }
}

export const computer = {
  nearby: false,
  pairings: 0,
  installs: new Map<string, object>(),
  beforeAnswer: async (_method: string, _publicKey: string): Promise<void> => {}
}

export function resetComputer(): void {
  computer.nearby = false
  computer.pairings = 0
  computer.installs.clear()
  computer.beforeAnswer = async () => {}
}

/** What scanning a computer's QR code does. */
export async function scan(publicKey: string, { nearby = false } = {}): Promise<void> {
  computer.nearby = nearby
  // A new entry is named after the time.
  vi.setSystemTime(Date.now() + 1)
  const { startPreProfilePairing } = await import('../pairing/pre-profile-pairing-coordinator')
  await startPreProfilePairing({
    offer: nearby ? { ...offerOf(publicKey), relay: undefined } : offerOf(publicKey),
    timeoutMs: 5_000
  }).result
}

export type ComputerRemoval = (remove: () => Promise<void>, hostId: string) => Promise<void>

/** What a start of the app gives: only what is stored survives. */
export async function startPhoneApp(
  device: { storage: Map<string, string>; onAppState: ((state: string) => void)[] },
  removal: ComputerRemoval = (run) => run()
) {
  vi.resetModules()
  device.onAppState = []
  const { phoneAccount } = await import('../account/phone-account')
  const { phoneComputers } = await import('../account/computers/phone-computers')
  const store = await import('../host-catalog/host-store')
  phoneAccount.start()
  phoneComputers.start(
    (...host) => removal(() => store.removeHost(...host), host[0]),
    store.forgetHostPairing
  )
  await vi.waitFor(() => expect(phoneAccount.getState()).not.toBe('unknown'))
  const open = (computer: typeof STUDIO, signal = new AbortController().signal) => {
    vi.setSystemTime(Date.now() + 1)
    return phoneComputers.open(computer, signal)
  }
  const hosts = async () => (await store.loadHostCatalog()).map((host) => host.publicKeyB64).sort()
  // What is on the phone's storage, shown or not.
  const stored = () =>
    JSON.parse(device.storage.get('orca:hosts') ?? '[]')
      .map((host: { publicKeyB64: string }) => host.publicKeyB64)
      .sort()
  const byCode = () =>
    JSON.parse(device.storage.get('orca:hosts') ?? '[]')
      .filter((host: { openedBy?: string }) => !host.openedBy)
      .map((host: { publicKeyB64: string }) => host.publicKeyB64)
  const { shownHosts } = await import('../account/computers/account-computers')
  const { computersToConnect } = await import('../account/computers/computers-to-connect')
  const shown = async () => {
    const state = phoneComputers.getState()
    const here = shownHosts(await store.loadHostCatalog(), state, phoneAccount.signInKey())
    const others = computersToConnect(state.list?.computers ?? [], here)
    return [...here.map((host) => host.publicKeyB64), ...others.map((one) => one.publicKey)]
  }
  return { phoneAccount, phoneComputers, open, hosts, shown, stored, byCode }
}
