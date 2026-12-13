import { describe, expect, it } from 'vitest'
import { RELAY_PAIRED_PHONE_LIMIT_CODE } from '../../../../shared/apimes/relay-paired-phone-limit'
import { mapRuntimeError } from './rpc-response'

describe('pairing.provisionRelay refusal past the paired-phone limit', () => {
  it('reaches the phone as its own code, so the phone can pair for the same network only', () => {
    // The relay control channel rejects with Error(code) (relay-control-requests.ts).
    const response = mapRuntimeError(
      'req-1',
      { runtimeId: 'runtime-1' },
      new Error(RELAY_PAIRED_PHONE_LIMIT_CODE)
    )
    expect(response).toMatchObject({ ok: false, error: { code: 'paired_phone_limit' } })
  })
})
