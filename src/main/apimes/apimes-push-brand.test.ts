import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { brandPushNotification } from './apimes-push-brand'

describe('push copy leaving for the gateway', () => {
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it('names APIMes instead of Orca', () => {
    expect(
      brandPushNotification({ title: 'Orca', body: 'An agent finished. Open Orca to view.' })
    ).toEqual({ title: 'APIMes', body: 'An agent finished. Open APIMes to view.' })
  })

  it('passes copy without the upstream name through unchanged', () => {
    const notification = { title: 'Claude finished', body: 'Fix the login page' }
    expect(brandPushNotification(notification)).toBe(notification)
  })
})
