import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isRefusedRelayPathPhone,
  provisionDroppingRefusedRelayPhone,
  REFUSED_RELAY_PHONE_REVOKE_DELAY_MS
} from './refused-relay-phone'
import type { MobilePairingConnectionContext } from '../../rpc/server/runtime-rpc-pairing-types'

const relay: MobilePairingConnectionContext = {
  deviceId: 'phone',
  connectionId: 'c1',
  transport: {
    transport: 'relay',
    relayHostId: 'h',
    relayDeviceId: 'phone',
    basisConnId: 'b',
    credentialKind: 'invite'
  }
}
const direct: MobilePairingConnectionContext = {
  deviceId: 'phone',
  connectionId: 'c1',
  transport: { transport: 'direct' }
}

describe('relay-refused phones', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('drops a relay-path phone the relay refused past the paired-phone limit', () => {
    expect(isRefusedRelayPathPhone(relay, new Error('paired_phone_limit'))).toBe(true)
  })

  it('keeps a same-network phone (LAN only) and phones refused for other reasons', () => {
    expect(isRefusedRelayPathPhone(direct, new Error('paired_phone_limit'))).toBe(false)
    expect(isRefusedRelayPathPhone(relay, new Error('relay_request_timeout'))).toBe(false)
    expect(isRefusedRelayPathPhone(relay, 'paired_phone_limit')).toBe(false)
  })

  it('passes the refusal to the phone first, then revokes the phone on this desktop', async () => {
    vi.useFakeTimers()
    const revoke = vi.fn(async () => true)
    const refused = provisionDroppingRefusedRelayPhone(
      relay,
      () => Promise.reject(new Error('paired_phone_limit')),
      revoke
    )
    await expect(refused).rejects.toThrow('paired_phone_limit')
    expect(revoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(REFUSED_RELAY_PHONE_REVOKE_DELAY_MS)
    expect(revoke).toHaveBeenCalledWith('phone')
  })

  it('leaves installed and LAN phones alone', async () => {
    vi.useFakeTimers()
    const revoke = vi.fn(async () => true)
    await expect(
      provisionDroppingRefusedRelayPhone(relay, async () => 'installed', revoke)
    ).resolves.toBe('installed')
    await expect(
      provisionDroppingRefusedRelayPhone(
        direct,
        () => Promise.reject(new Error('paired_phone_limit')),
        revoke
      )
    ).rejects.toThrow('paired_phone_limit')
    await vi.advanceTimersByTimeAsync(REFUSED_RELAY_PHONE_REVOKE_DELAY_MS)
    expect(revoke).not.toHaveBeenCalled()
  })
})
