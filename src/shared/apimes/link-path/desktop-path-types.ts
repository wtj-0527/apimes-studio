import type { DesktopRoute } from '../desktop-remote'
export class CarrierClosed extends Error {
  constructor() {
    super('closed')
  }
}
export type Carrier = {
  route: DesktopRoute
  transcript: string
  send: (value: string) => void
  close: () => void
  busy: () => boolean
}
export type Hooks = {
  online: () => boolean
  live: () => boolean
  /** `reason`: why it replaced a path that still worked. */
  active: (carrier: Carrier, reason: 'route_silent' | 'preferred_route') => void
  lost: (reason: string, silentMs?: number) => void
  expire: (reason: string) => void
  suspect: () => void
  recovered?: () => void
}
export type Candidate = {
  path: Carrier
  epoch: number
  key: Uint8Array
  timer: ReturnType<typeof setTimeout>
}
