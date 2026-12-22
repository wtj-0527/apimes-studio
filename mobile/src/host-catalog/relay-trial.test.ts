import { expect, it } from 'vitest'
import { hostStatusSchema } from '../transport/hosts/host-status-reply-schema'
import { StoredHostProfileSchema } from './host-profile'
import { withReportedDescriptor } from './host-name-identity'

it('round trips a paired trial across restart and clears it on a paid or legacy status', () => {
  const profile = {
    id: 'h',
    name: 'Host',
    endpoint: 'ws://local',
    publicKeyB64: 'key',
    lastConnected: 0
  }
  function report(reply: unknown) {
    const status = hostStatusSchema.parse(reply)
    return { machineName: 'Host', platform: null, relayTrialEndsAt: status.relayTrialEndsAt }
  }
  const saved = StoredHostProfileSchema.parse(
    JSON.parse(JSON.stringify(withReportedDescriptor(profile, report({ relayTrialEndsAt: 1234 }))))
  )
  expect(saved.relayTrialEndsAt).toBe(1234)
  for (const reply of [{ relayTrialEndsAt: null }, {}, { relayTrialEndsAt: 'invalid' }]) {
    expect(withReportedDescriptor(saved, report(reply)).relayTrialEndsAt).toBeUndefined()
  }
})
