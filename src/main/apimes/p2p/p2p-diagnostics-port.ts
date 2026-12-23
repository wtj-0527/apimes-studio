import type { Attempt } from './phone-stats'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
// APIMes fork layer: the P2P diagnostic's desktop end, behind a port. Only Electron has the
// Chromium WebRTC it uses; Node hosts (orcad) install nothing and answer desktop-unsupported.
import type { P2pDiagnosticsOpenResult } from '../../../shared/apimes/p2p/p2p-diagnostics-contract'

export type P2pDiagnosticsPort = {
  session?(offer: string, attach: (socket: PeerSocket) => void, attempt?: Attempt): Promise<string>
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

export async function loadP2pDiagnosticsPort(): Promise<P2pDiagnosticsPort | null> {
  return loader ? loader() : null
}
