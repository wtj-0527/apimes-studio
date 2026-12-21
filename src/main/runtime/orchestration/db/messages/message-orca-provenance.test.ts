import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../shared/branding/apimes-fork-mode'
import { senderAddressName } from '../../../../../shared/orchestration/mailbox/sender-address-name'
import { RESERVED_SYSTEM_MAIL_SENDERS } from '../../../../../shared/orchestration/mailbox/system-mail-senders'
import { callerMailProvenance } from './message-orca-provenance'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

// A sender shown as the product must be one no caller's --from can claim.
it('shows only reserved system senders as APIMes, and no caller may send as one', () => {
  expect([...RESERVED_SYSTEM_MAIL_SENDERS]).toEqual(
    expect.arrayContaining(['orca:automations', 'orca:side-chat'])
  )
  for (const sender of RESERVED_SYSTEM_MAIL_SENDERS) {
    expect(senderAddressName(sender)).toBe('APIMes')
    expect(() => callerMailProvenance({ from: sender })).toThrow(/own sender/)
  }
  expect(senderAddressName('orca:notices')).toBe('orca:notices')
  expect(callerMailProvenance({ from: 'orca:notices', payload: '{}' })).toBe('{}')
})
