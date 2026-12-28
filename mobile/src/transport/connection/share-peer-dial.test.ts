import { afterEach, expect, it, vi } from 'vitest'

const vpn = vi.hoisted((): { isOn: () => boolean } => ({ isOn: () => true }))
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }))
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({ isVpnOn: () => vpn.isOn() })
}))
vi.mock('./route-settings', () => ({ loadRoutes: async () => {}, routeSettings: () => null }))
vi.mock('../../platform/random-v4-uuid', () => ({ randomV4Uuid: () => 'id' }))
vi.mock('../encryption/mobile-paired-e2ee-primitives', () => ({
  MOBILE_PAIRED_E2EE_PRIMITIVES: {}
}))

import { peerChannels } from './peer-channels'
import { sharePeerDirect } from './share-peer-dial'

afterEach(() => peerChannels().forEach(({ socket }) => socket.close()))

const lan = 'a=candidate:1 1 udp 2 192.168.1.5 5000 typ host'
const tunnel = 'a=candidate:2 1 udp 2 10.8.0.2 5001 typ host'
const outside = 'a=candidate:3 1 udp 1 203.0.113.7 6000 typ srflx raddr 0.0.0.0 rport 9'

async function told(during: boolean[]): Promise<string[]> {
  const looks = [...during]
  vpn.isOn = () => looks.shift()!
  let offer = ''
  void sharePeerDirect(() => {})
    .dial(
      async (sdp) => {
        offer = sdp
        return 'answer'
      },
      new AbortController().signal,
      () => {}
    )
    .catch(() => {})
  await peerChannels().at(-1)!.negotiate([lan, tunnel, outside].join('\r\n'), 'id')
  return offer.split('\r\n')
}

it('tells a teammate none of this phone’s own addresses while a VPN is on, or was as they were read', async () => {
  expect(await told([true, true])).toEqual([outside])
  expect(await told([true, false])).toEqual([outside])
  expect(await told([false, true])).toEqual([outside])
  expect(await told([false, false])).toContain(lan)
})
