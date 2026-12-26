import nacl from 'tweetnacl'
import { createPairedE2EEClientHandshake } from '../../../shared/remote-runtime/e2ee/paired-e2ee-client-handshake'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'

const h = createPairedE2EEClientHandshake({
  primitives: NODE_PAIRED_E2EE_PRIMITIVES,
  hostPublicKeyB64: process.argv[2]!,
  framing: 'v2',
  transport: 'relay',
  relayHostId: 'AbCdEf0123_-xyZ9'
})
const device = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7))
let step = 0
process.on('message', async (raw: string) => {
  if (step++ === 0) {
    if (h.acceptReadyText(raw) !== 'accepted') {
      throw new Error('unexpected ready')
    }
    const auth = await h.sealAuth(
      {
        kind: 'device-key',
        deviceId: 'desktop:grant',
        sign: async (bytes) => nacl.sign.detached(bytes, device.secretKey)
      },
      { clientCapabilities: [] }
    )
    process.send!(auth)
    return
  }
  const plain = h.channel.openText(raw)
  if (!plain) {
    throw new Error('unexpected frame')
  }
  if (step === 2) {
    if (h.classifyAuthReply(plain).kind !== 'authenticated') {
      throw new Error('auth failed')
    }
    process.send!(h.channel.sealText(JSON.stringify({ method: 'addresses' })))
    return
  }
  if (step === 3) {
    if (!Array.isArray(JSON.parse(plain))) {
      throw new Error('expected legacy addresses')
    }
    process.send!(h.channel.sealText(JSON.stringify({ method: 'relay' })))
    return
  }
  process.send!(JSON.parse(plain))
})
process.send!(h.helloText())
