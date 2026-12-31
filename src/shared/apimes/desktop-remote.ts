export const desktopRoutes = ['direct', 'peer', 'relay'] as const
export type DesktopRoute = (typeof desktopRoutes)[number]
export type DesktopPreferences = Record<DesktopRoute, boolean>
export const DESKTOP_ENDPOINT = 'apimes-desktop:'
export function desktopEndpoint(endpoint: string) {
  return endpoint.startsWith(DESKTOP_ENDPOINT)
}
export type DesktopInvite = { inviteId: string; code: string; expiresAt: number }
export type DesktopPairing = {
  inviteId: string
  state: 'open' | 'pending' | 'approved' | 'denied' | 'revoked' | 'expired'
  expiresAt: number
  hostId: string
  hostPublicKeyB64: string
  hostKey: string
  hostName: string
  claimId: string
  deviceKey: string
  deviceId: string
  deviceName: string
  checkCode: string
  grantId: string
  revision: number
  nextInvite?: DesktopInvite
}
export type DesktopCommand =
  | { action: 'setRoute'; route: DesktopRoute; allowed: boolean }
  | { action: 'reconnect'; id: string }
  | { action: 'retryPath'; environmentId: string }
  | { action: 'measure'; id: string; route: 'peer' | 'relay'; token: string }
  | { action: 'cancelMeasure'; token: string }
  | { action: 'list' | 'create' }
  /** `environmentId` re-pairs that saved computer, and refuses a code from any other. */
  | { action: 'claim'; code: string; environmentId?: string }
  | { action: 'status' | 'revoke' | 'finishFirst'; id: string }
  | { action: 'computers' }
  /** Opens another computer of the account. `trial`: the user was told that this starts the trial. */
  | { action: 'open'; computerId: string; trial: boolean; token: string }
  | { action: 'cancelOpen'; token: string }
  /** Lets a computer that was removed here connect directly again. `id` is its device key. */
  | { action: 'allowComputer'; id: string }
/** Another computer of the account that isn't among the saved ones. */
export type OtherComputer = {
  id: string
  name: string
  platform: string
  online: boolean
  /** Its app is from before computers opened each other. */
  outdated?: true
  /** The saved computer it was before its data was wiped. */
  replaces?: string
}
/** A computer that may not connect directly: removed here, or possibly one that was. */
export type RemovedComputer = { id: string; name: string; unsure?: true }
export type DesktopView = {
  enabled: boolean
  preferences?: DesktopPreferences
  reconnect?: string[]
  probe?: ProbeResult
  error?: string
  trial?: boolean
  account?: string
  environmentId?: string
  /** The code re-paired a saved computer instead of adding one. */
  repaired?: true
  /** The first connection failed, so the computer has its earlier access link back. */
  restored?: true
  /** Absent when the account's computers can't connect directly, or the list can't be had. */
  computers?: OtherComputer[]
  removed?: RemovedComputer[]
  invite?: DesktopInvite
  state?: DesktopPairing['state']
  claim?: { id: string }
  devices?: {
    id: string
    environmentId?: string
    name: string
    machineName?: string
    online?: boolean
    lastConnectedAt?: number
    connecting?: boolean
    offerReconnect?: boolean
    route?: DesktopRoute
    error?: 'desktop_account_limit'
  }[]
}

export function desktopOffer(desktop: { id: string; grantId: string; hostPublicKeyB64: string }) {
  return {
    v: 2,
    scope: 'runtime',
    endpoint: DESKTOP_ENDPOINT + desktop.id,
    deviceToken: 'desktop-reference',
    publicKeyB64: desktop.hostPublicKeyB64,
    pairedDeviceId: `desktop:${desktop.grantId}`
  } as const
}

export type ProbeResult = { ms: number; mbps: number } | 'upgrade' | 'failed' | 'busy'

/** Sent to every window once a computer that connected directly is on. */
export const COMPUTER_CONNECTED_CHANNEL = 'desktopRemote:computerConnected'
export type ConnectedComputer = { id: string; name: string }
