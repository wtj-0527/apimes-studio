import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import { brandPushNotification } from './mes-push-brand'

describe('push copy leaving for the gateway', () => {
  beforeEach(() => setMesUpstreamTestMode(false))
  afterEach(() => setMesUpstreamTestMode(true))

  it('names APIMes Studio instead of Orca', () => {
    expect(
      brandPushNotification({ title: 'Orca', body: 'An agent finished. Open Orca to view.' })
    ).toEqual({ title: 'APIMes Studio', body: 'An agent finished. Open APIMes Studio to view.' })
  })

  it('passes copy without the upstream name through unchanged', () => {
    const notification = { title: 'Claude finished', body: 'Fix the login page' }
    expect(brandPushNotification(notification)).toBe(notification)
  })
})
