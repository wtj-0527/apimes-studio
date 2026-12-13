import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DeviceRegistry } from './device-registry'
import type { DeviceEntry } from './device-entry'
import { earlierPairingsOfPhone } from './phone-install-pairings'

const INSTALL = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'

function row(deviceId: string, extra: Partial<DeviceEntry> = {}): DeviceEntry {
  return { deviceId, name: 'V2324HA', scope: 'mobile', pairedAt: 1, lastSeenAt: 2, ...extra }
}

describe('earlierPairingsOfPhone', () => {
  it('lists the same install’s other persistent phone rows only', () => {
    const current = row('new-key', {
      credentialKind: 'device-key',
      forkedFrom: 'anchor-2',
      phoneInstallId: INSTALL
    })
    const devices = [
      row('anchor-1'),
      row('old-key', {
        credentialKind: 'device-key',
        forkedFrom: 'anchor-1',
        phoneInstallId: INSTALL
      }),
      row('anchor-2'),
      current,
      row('other-phone', {
        credentialKind: 'device-key',
        phoneInstallId: 'ZyXwVuTsRqPoNmLkJiHgFeDcBa987654'
      }),
      row('no-install', { credentialKind: 'device-key' }),
      row('relayed', { parentDeviceId: 'desktop', phoneInstallId: INSTALL }),
      row('session', { ephemeral: true, phoneInstallId: INSTALL }),
      row('computer', { scope: 'runtime', phoneInstallId: INSTALL })
    ]
    expect(earlierPairingsOfPhone(devices, current).map((d) => d.deviceId)).toEqual(['old-key'])
  })

  it('retires nothing for a row without an install id', () => {
    const current = row('new-key', { credentialKind: 'device-key' })
    expect(earlierPairingsOfPhone([row('old-key'), current], current)).toEqual([])
  })
})

describe('forkDeviceKey install id', () => {
  it('remembers the install id on a persistent fork, never on a session fork', () => {
    const registry = new DeviceRegistry(mkdtempSync(join(tmpdir(), 'apimes-install-id-')))
    const legacy = registry.addDevice('Mobile Device', 'mobile')
    const kept = registry.forkDeviceKey(legacy.deviceId, 'cGVyc2lzdGVudA==', 'Phone', {
      phoneInstallId: INSTALL
    })
    expect(registry.getDevice(kept.deviceId)?.phoneInstallId).toBe(INSTALL)
    const session = registry.forkDeviceKey(legacy.deviceId, 'c2Vzc2lvbg==', 'Phone', {
      ephemeral: true,
      phoneInstallId: INSTALL
    })
    expect(registry.getDevice(session.deviceId)?.phoneInstallId).toBeUndefined()
  })
})
