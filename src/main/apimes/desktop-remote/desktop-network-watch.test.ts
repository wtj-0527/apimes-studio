import type { NetworkInterfaceInfo } from 'node:os'
import { expect, it } from 'vitest'
import { localNetworks, NetworkWatch } from './desktop-network-watch'

function item(address: string, mac = '02:00:00:00:00:01'): NetworkInterfaceInfo {
  const shared = { address, netmask: '', mac, cidr: null, internal: address === '127.0.0.1' }
  return address.includes(':')
    ? { ...shared, family: 'IPv6', scopeid: 0 }
    : { ...shared, family: 'IPv4' }
}
const none = '00:00:00:00:00:00'
const wifi = [item('192.0.2.10'), item('2001:db8:1:2:a::1'), item('fe80::1')]
const at = (...lists: NetworkInterfaceInfo[][]) =>
  localNetworks(Object.fromEntries(lists.map((list, i) => [`if${i}`, list])))

// Asking a good link for an answer at the wrong moment can cost it, so only a real move may ask.
it('reports a move only when an address in use went away and another is there', () => {
  const watch = new NetworkWatch()
  const lan = [item('198.51.100.7')]
  expect(watch.check(at(wifi, lan))).toBeUndefined()
  expect(watch.check(at(lan, wifi.toReversed()))).toBeUndefined()
  const rotated = [item('192.0.2.10'), item('2001:db8:1:2:ffff::9')]
  expect(watch.check(at(rotated, lan))).toBeUndefined()
  const tunnel = [item('100.64.0.1', none), item('198.18.0.1', none)]
  expect(watch.check(at(wifi, lan, tunnel, [item('127.0.0.1')]))).toBeUndefined()
  expect(watch.check(at(wifi, lan))).toBeUndefined()
  expect(watch.check(at(wifi, lan, [item('172.17.0.1')]))).toBe('changed')
  expect(watch.check(at(wifi))).toBe('moved')
  // Wi-Fi drops and the same network comes back.
  expect(watch.check(at())).toBe('offline')
  expect(watch.check(at(wifi))).toBe('changed')
  // Wi-Fi changes network, with a moment without any address, while a tunnel stays up.
  expect(watch.check(at(tunnel))).toBe('offline')
  expect(watch.check(at([item('203.0.113.5')], tunnel))).toBe('moved')
  expect(watch.check(at([item('203.0.113.5')], tunnel))).toBeUndefined()
})
