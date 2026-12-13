import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { describe, expect, it, vi } from 'vitest'
import { DeviceRegistry } from './pairing/device-registry'
import { RuntimeRpcMobileDevices } from './runtime-rpc-mobile-devices'

const INSTALL = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'

function publicKey(): string {
  return Buffer.from(nacl.sign.keyPair().publicKey).toString('base64')
}

class TestMobileDevices extends RuntimeRpcMobileDevices {
  readonly revokedRelay: string[] = []
  constructor(registry: DeviceRegistry) {
    super({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub only exercises mobile device revocation.
      runtime: {
        forgetClientNavigationState: vi.fn(),
        configureNotificationDismissalStore: vi.fn()
      } as never,
      userDataPath: mkdtempSync(join(tmpdir(), 'apimes-phone-install-')),
      methods: []
    })
    this.deviceRegistry = registry
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal socket wiring stub for terminateDeviceConnections.
    this.mobileSocketWiring = { terminateDeviceConnections: vi.fn() } as never
  }
  override queueRelayDeviceRevoke(binding: { relayDeviceId: string }): boolean {
    this.revokedRelay.push(binding.relayDeviceId)
    return true
  }
  retire(deviceId: string): boolean {
    return this.retireEarlierPhonePairings(deviceId)
  }
}

describe('one phone install keeps one pairing (APIMes fork layer)', () => {
  it('revokes the install’s earlier pairing, its hidden anchor and that anchor’s Relay credential', () => {
    const registry = new DeviceRegistry(mkdtempSync(join(tmpdir(), 'apimes-phone-install-')))
    // First pairing: a token anchor bound to Relay, forked into the phone's key row.
    const oldAnchor = registry.addDevice('Mobile 2026/12/12', 'mobile')
    registry.setRelayBinding(oldAnchor.deviceId, {
      relayHostId: 'tuyfPz59UGznh0bh',
      relayDeviceId: oldAnchor.deviceId,
      ownerIdentityKey: 'owner'
    })
    const oldKey = registry.forkDeviceKey(oldAnchor.deviceId, publicKey(), 'V2324HA', {
      phoneInstallId: INSTALL
    })
    // Another phone stays.
    const otherAnchor = registry.addDevice('Mobile 2026/12/12', 'mobile')
    const otherKey = registry.forkDeviceKey(otherAnchor.deviceId, publicKey(), 'iPhone')
    // The same phone pairs again.
    const newAnchor = registry.addDevice('Mobile 2026/12/12', 'mobile')
    const newKey = registry.forkDeviceKey(newAnchor.deviceId, publicKey(), 'V2324HA', {
      phoneInstallId: INSTALL
    })

    const devices = new TestMobileDevices(registry)
    expect(devices.retire(newKey.deviceId)).toBe(true)
    expect(registry.getDevice(oldKey.deviceId)).toBeNull()
    expect(registry.getDevice(oldAnchor.deviceId)).toBeNull()
    expect(devices.revokedRelay).toEqual([oldAnchor.deviceId])
    for (const kept of [newKey, newAnchor, otherKey, otherAnchor]) {
      expect(registry.getDevice(kept.deviceId)).not.toBeNull()
    }
    // Nothing more to retire.
    expect(devices.retire(newKey.deviceId)).toBe(false)
  })

  it('keeps a shared anchor while another key row of it remains', () => {
    const registry = new DeviceRegistry(mkdtempSync(join(tmpdir(), 'apimes-phone-install-')))
    const anchor = registry.addDevice('Mobile 2026/12/12', 'mobile')
    const firstKey = registry.forkDeviceKey(anchor.deviceId, publicKey(), 'V2324HA', {
      phoneInstallId: INSTALL
    })
    const secondKey = registry.forkDeviceKey(anchor.deviceId, publicKey(), 'V2324HA', {
      phoneInstallId: INSTALL
    })

    expect(new TestMobileDevices(registry).retire(secondKey.deviceId)).toBe(true)
    expect(registry.getDevice(firstKey.deviceId)).toBeNull()
    expect(registry.getDevice(secondKey.deviceId)).not.toBeNull()
    expect(registry.getDevice(anchor.deviceId)).not.toBeNull()
  })

  it('keeps the install id across a registry reload', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apimes-phone-install-'))
    const registry = new DeviceRegistry(dir)
    const anchor = registry.addDevice('Mobile', 'mobile')
    const key = registry.forkDeviceKey(anchor.deviceId, publicKey(), 'V2324HA', {
      phoneInstallId: INSTALL
    })
    expect(new DeviceRegistry(dir).getDevice(key.deviceId)?.phoneInstallId).toBe(INSTALL)
    // Computers and session keys never carry one.
    const computer = registry.addDevice('Laptop', 'runtime')
    const computerKey = registry.forkDeviceKey(computer.deviceId, publicKey(), 'Laptop', {
      phoneInstallId: INSTALL
    })
    expect(computerKey.phoneInstallId).toBeUndefined()
    const session = registry.forkDeviceKey(anchor.deviceId, publicKey(), 'Browser', {
      ephemeral: true,
      phoneInstallId: INSTALL
    })
    expect(session.phoneInstallId).toBeUndefined()
  })
})
