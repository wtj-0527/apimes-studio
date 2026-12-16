// APIMes fork layer: the P2P diagnostic's desktop end, behind a port. Only Electron has the
// Chromium WebRTC it uses; Node hosts (orcad) install nothing and answer desktop-unsupported.
import type { P2pDiagnosticsOpenResult } from '../../../shared/apimes/p2p/p2p-diagnostics-contract'

export type P2pDiagnosticsPort = {
  open(deviceId: string, sessionId: string, offerSdp: string): Promise<P2pDiagnosticsOpenResult>
  close(deviceId: string, sessionId: string): void
}

let loader: (() => Promise<P2pDiagnosticsPort>) | null = null

export function setP2pDiagnosticsPortLoader(next: () => Promise<P2pDiagnosticsPort>): void {
  loader = next
}

export async function loadP2pDiagnosticsPort(): Promise<P2pDiagnosticsPort | null> {
  return loader ? loader() : null
}
