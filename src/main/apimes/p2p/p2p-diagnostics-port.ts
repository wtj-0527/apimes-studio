import type { Attempt } from './phone-stats'
import type { ShareDirectDial } from '#shared/apimes/link-path/share-path-client'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
// APIMes fork layer: the P2P diagnostic's desktop end, behind a port. Only Electron has the
// Chromium WebRTC it uses; Node hosts (orcad) install nothing and answer desktop-unsupported.
import type { P2pDiagnosticsOpenResult } from '../../../shared/apimes/p2p/p2p-diagnostics-contract'

export type P2pDiagnosticsPort = {
  session?(offer: string, attach: (socket: PeerSocket) => void, attempt?: Attempt): Promise<string>
  /** For agents shared between two accounts: neither end's virtual networks reach the other. */
  share?: {
    answer(offer: string, attach: (socket: PeerSocket) => void): Promise<string>
    dial: ShareDirectDial
  }
  open(
    deviceId: string,
    sessionId: string,
    offerSdp: string,
    connection?: string,
    signal?: AbortSignal,
    attempt?: Attempt
  ): Promise<P2pDiagnosticsOpenResult>
  send?(
    device: string,
    connection: string,
    sessionId: string,
    id: number,
    data: string
  ): Promise<boolean>
  close(deviceId: string, sessionId: string): void
}

let loader: (() => Promise<P2pDiagnosticsPort>) | null = null

export function setP2pDiagnosticsPortLoader(next: () => Promise<P2pDiagnosticsPort>): void {
  loader = next
}

/** Whether this host has WebRTC at all, known before it is loaded. */
export const hasP2pDiagnosticsPort = (): boolean => loader !== null

export async function loadP2pDiagnosticsPort(): Promise<P2pDiagnosticsPort | null> {
  return loader ? loader() : null
}
