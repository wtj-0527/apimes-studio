import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ clipboard: { writeText: vi.fn() }, shell: { openExternal: vi.fn() } }))
const currentApimesKey = vi.fn<() => string | null>()
vi.mock('../apimes/apimes-cloud-account', () => ({ currentApimesKey: () => currentApimesKey() }))
// The store only reaches the (mocked) key lookup; whether one is set is what matters.
let storeSet = false
vi.mock('./apimes-feedback-store', () => ({ apimesFeedbackStore: () => (storeSet ? {} : null) }))

import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { apimesCloud } from '../../../shared/branding/apimes-cloud'
import { APIMES_TICKETS_URL } from '../../../shared/apimes/apimes-studio-downloads'
import { APIMES_FEEDBACK_SIGN_IN_REQUIRED_STATUS } from '../../../shared/apimes/apimes-feedback-status'
import {
  apimesFeedbackHeaders,
  apimesFeedbackSignedOut,
  type ApimesFeedbackSignedOutDeps
} from './apimes-feedback'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => {
  setApimesUpstreamTestMode(true)
  storeSet = false
  currentApimesKey.mockReset()
})

function deps(
  hasKey: boolean
): ApimesFeedbackSignedOutDeps & { copied: string[]; opened: string[] } {
  const copied: string[] = []
  const opened: string[] = []
  return {
    copied,
    opened,
    hasKey: () => hasKey,
    copy: (text) => copied.push(text),
    openExternal: async (url) => opened.push(url)
  }
}

describe('APIMes feedback', () => {
  it('posts to the APIMes ticket endpoint', () => {
    expect(apimesCloud().feedbackUrl).toBe('https://cloud.apimes.com/v1/app/feedback')
  })

  it('authorizes with the APIMes device key', () => {
    expect(apimesFeedbackHeaders()).toEqual({})
    storeSet = true
    currentApimesKey.mockReturnValue(null)
    expect(apimesFeedbackHeaders()).toEqual({})
    currentApimesKey.mockReturnValue('sk-device')
    expect(apimesFeedbackHeaders()).toEqual({ Authorization: 'Bearer sk-device' })
    currentApimesKey.mockImplementation(() => {
      throw new Error('unreadable settings')
    })
    expect(apimesFeedbackHeaders()).toEqual({})
  })

  it('signed in, the submission goes out', async () => {
    const d = deps(true)
    await expect(apimesFeedbackSignedOut({ feedback: 'hi' }, d)).resolves.toBeNull()
    expect(d.copied).toEqual([])
  })

  it('signed out, feedback is copied and the ticket page opens', async () => {
    const d = deps(false)
    await expect(
      apimesFeedbackSignedOut({ feedback: 'broken pairing', submissionType: 'feedback' }, d)
    ).resolves.toEqual({
      ok: false,
      status: APIMES_FEEDBACK_SIGN_IN_REQUIRED_STATUS,
      error: 'sign_in_required'
    })
    expect(d.copied).toEqual(['broken pairing'])
    expect(d.opened).toEqual([APIMES_TICKETS_URL])
  })

  it('signed out, a crash report just fails', async () => {
    const d = deps(false)
    const result = await apimesFeedbackSignedOut({ feedback: 'trace', submissionType: 'crash' }, d)
    expect(result?.ok).toBe(false)
    expect(d.copied).toEqual([])
    expect(d.opened).toEqual([])
  })

  it('a failing browser hand-off still reports sign-in required', async () => {
    const d = deps(false)
    d.openExternal = async () => {
      throw new Error('no browser')
    }
    await expect(apimesFeedbackSignedOut({ feedback: 'x' }, d)).resolves.toMatchObject({
      status: 401
    })
  })

  it('upstream changes nothing', async () => {
    setApimesUpstreamTestMode(true)
    storeSet = true
    currentApimesKey.mockReturnValue('sk-device')
    expect(apimesFeedbackHeaders()).toEqual({})
    await expect(apimesFeedbackSignedOut({ feedback: 'x' }, deps(false))).resolves.toBeNull()
  })
})
