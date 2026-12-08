import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ clipboard: { writeText: vi.fn() }, shell: { openExternal: vi.fn() } }))
const currentApimesKey = vi.fn<() => string | null>()
vi.mock('../apimes/apimes-cloud-account', () => ({ currentApimesKey: () => currentApimesKey() }))
// The store only reaches the (mocked) key lookup; whether one is set is what matters.
let storeSet = false
vi.mock('./mes-feedback-store', () => ({ mesFeedbackStore: () => (storeSet ? {} : null) }))

import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { mesCloud } from '../../../shared/branding/mes-cloud'
import { APIMES_TICKETS_URL } from '../../../shared/mes/apimes-studio-downloads'
import { MES_FEEDBACK_SIGN_IN_REQUIRED_STATUS } from '../../../shared/mes/mes-feedback-status'
import {
  mesFeedbackHeaders,
  mesFeedbackSignedOut,
  type MesFeedbackSignedOutDeps
} from './mes-feedback'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => {
  setMesUpstreamTestMode(true)
  storeSet = false
  currentApimesKey.mockReset()
})

function deps(hasKey: boolean): MesFeedbackSignedOutDeps & { copied: string[]; opened: string[] } {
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

describe('Mes feedback', () => {
  it('posts to the APIMes ticket endpoint', () => {
    expect(mesCloud().feedbackUrl).toBe('https://cloud.apimes.com/v1/app/feedback')
  })

  it('authorizes with the APIMes device key', () => {
    expect(mesFeedbackHeaders()).toEqual({})
    storeSet = true
    currentApimesKey.mockReturnValue(null)
    expect(mesFeedbackHeaders()).toEqual({})
    currentApimesKey.mockReturnValue('sk-device')
    expect(mesFeedbackHeaders()).toEqual({ Authorization: 'Bearer sk-device' })
    currentApimesKey.mockImplementation(() => {
      throw new Error('unreadable settings')
    })
    expect(mesFeedbackHeaders()).toEqual({})
  })

  it('signed in, the submission goes out', async () => {
    const d = deps(true)
    await expect(mesFeedbackSignedOut({ feedback: 'hi' }, d)).resolves.toBeNull()
    expect(d.copied).toEqual([])
  })

  it('signed out, feedback is copied and the ticket page opens', async () => {
    const d = deps(false)
    await expect(
      mesFeedbackSignedOut({ feedback: 'broken pairing', submissionType: 'feedback' }, d)
    ).resolves.toEqual({
      ok: false,
      status: MES_FEEDBACK_SIGN_IN_REQUIRED_STATUS,
      error: 'sign_in_required'
    })
    expect(d.copied).toEqual(['broken pairing'])
    expect(d.opened).toEqual([APIMES_TICKETS_URL])
  })

  it('signed out, a crash report just fails', async () => {
    const d = deps(false)
    const result = await mesFeedbackSignedOut({ feedback: 'trace', submissionType: 'crash' }, d)
    expect(result?.ok).toBe(false)
    expect(d.copied).toEqual([])
    expect(d.opened).toEqual([])
  })

  it('a failing browser hand-off still reports sign-in required', async () => {
    const d = deps(false)
    d.openExternal = async () => {
      throw new Error('no browser')
    }
    await expect(mesFeedbackSignedOut({ feedback: 'x' }, d)).resolves.toMatchObject({ status: 401 })
  })

  it('upstream changes nothing', async () => {
    setMesUpstreamTestMode(true)
    storeSet = true
    currentApimesKey.mockReturnValue('sk-device')
    expect(mesFeedbackHeaders()).toEqual({})
    await expect(mesFeedbackSignedOut({ feedback: 'x' }, deps(false))).resolves.toBeNull()
  })
})
