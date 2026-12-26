import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'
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
  active: (carrier: Carrier) => void
  lost: () => void
  expire: () => void
  suspect: () => void
  recovered?: () => void
}
export type Candidate = { path: Carrier; epoch: number; key: Buffer; timer: NodeJS.Timeout }
