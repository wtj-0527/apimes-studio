import { describe, expect, it } from 'vitest'
import { ownerPhoneId } from './apimes-p2p-diagnostics'

describe('ownerPhoneId', () => {
  it('admits only a phone paired with this desktop itself', () => {
    expect(ownerPhoneId({ clientKind: 'mobile', pairedDeviceId: 'phone-1' })).toBe('phone-1')
    // Relayed through another desktop or delegated: it must not learn this machine's address.
    expect(
      ownerPhoneId({
        clientKind: 'mobile',
        pairedDeviceId: 'phone-1',
        pairedDeviceParentId: 'mac-2'
      })
    ).toBeNull()
    expect(ownerPhoneId({ clientKind: 'runtime', pairedDeviceId: 'desktop-3' })).toBeNull()
    expect(ownerPhoneId({ clientKind: 'mobile' })).toBeNull()
  })
})
