import type WebSocket from 'ws'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { createPairedE2EEClientHandshake } from '../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { DesktopControl } from './desktop-control'
export type Socket = WebSocket | PeerSocket
export function exchange(s: Socket, text: string) {
  return new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), 12000)
    s.onmessage = (e: { data: unknown }) => {
      clearTimeout(t)
      resolve(String(e.data))
    }
    s.onclose = () => {
      clearTimeout(t)
      reject(new Error('closed'))
    }
    s.send(text)
  })
}
export async function authenticate(
  control: {
    grant: Pick<DesktopControl['grant'], 'hostId' | 'hostPublicKeyB64' | 'grantId'>
    api: Pick<DesktopControl['api'], 'sign'>
    stage?: string
  },
  s: Socket,
  caps: readonly string[],
  signal = false
) {
  const h = createPairedE2EEClientHandshake({
    primitives: NODE_PAIRED_E2EE_PRIMITIVES,
    hostPublicKeyB64: control.grant.hostPublicKeyB64,
    framing: 'v2',
    ...(signal
      ? { transport: 'relay', relayHostId: control.grant.hostId }
      : { transport: 'direct' })
  })
  if (h.acceptReadyText(await exchange(s, h.helloText())) !== 'accepted') {
    throw new Error('identity')
  }
  if (signal) {
    control.stage = 'signal_authentication'
  }
  const auth = await h.sealAuth(
    {
      kind: 'device-key',
      deviceId: `desktop:${control.grant.grantId}`,
      sign: async (bytes) => control.api.sign(bytes)
    },
    { clientCapabilities: caps }
  )
  const reply = h.channel.openText(await exchange(s, auth))
  if (!reply || h.classifyAuthReply(reply).kind !== 'authenticated') {
    throw new Error('identity')
  }
  return h
}
