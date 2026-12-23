export type DesktopRoute = 'direct' | 'peer' | 'relay'
export const DESKTOP_ENDPOINT = 'apimes-desktop:'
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
  | { action: 'list' | 'create' }
  | { action: 'claim'; code: string }
  | { action: 'status' | 'revoke'; id: string }
  | { action: 'decide'; id: string; approve: boolean }
export type DesktopView = {
  enabled: boolean
  error?: string
  trial?: boolean
  planExpiresAt?: number
  account?: string
  environmentId?: string
  invite?: DesktopInvite
  state?: DesktopPairing['state']
  claim?: { id: string; name: string; checkCode: string; fingerprint: string; expiresAt: number }
  devices?: { id: string; environmentId?: string; name: string; route?: DesktopRoute }[]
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
