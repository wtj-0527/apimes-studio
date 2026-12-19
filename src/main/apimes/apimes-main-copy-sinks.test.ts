import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import {
  orcaCallbackReceivedPage,
  orcaCallbackSuccessPage,
  orcaCloudCallbackOutcome
} from '../orca-profiles/cloud-auth/profile-cloud-callback-page'
import { errorResponse } from '../runtime/rpc/responses/rpc-response'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('APIMes Studio copy that skips i18n', () => {
  it('the sign-in tabs name APIMes, never Orca', () => {
    const pages = [
      orcaCallbackReceivedPage(),
      orcaCallbackSuccessPage('Signed in to Linear'),
      orcaCloudCallbackOutcome({ status: 'connected' }),
      orcaCloudCallbackOutcome({ status: 'cancelled' }),
      orcaCloudCallbackOutcome({ status: 'failed', error: 'code expired' })
    ].join('\n')
    expect(pages).not.toMatch(/Orca/)
    expect(orcaCloudCallbackOutcome({ status: 'connected' })).toContain(
      '<h1>Signed in to APIMes</h1>'
    )
    expect(orcaCloudCallbackOutcome({ status: 'cancelled' })).toContain(
      'APIMes stopped waiting for this sign-in. Return to APIMes to sign in again.'
    )
  })

  it('brands assembled error text without rewriting RPC identifiers or recovery data', () => {
    const data = { plugin: 'orca/worker', path: '/usr/bin/orca' }
    const result = errorResponse(
      'probe',
      { runtimeId: 'r' },
      'runtime_error',
      ['Update Or', 'ca on this host.'].join(''),
      data
    )
    expect(result.error).toEqual({
      code: 'runtime_error',
      message: 'Update APIMes on this host.',
      data: { plugin: 'orca/worker', path: '/usr/bin/orca' }
    })
  })

  it('runtime RPC errors reach the phone, web and CLI rebranded', () => {
    const meta = { runtimeId: 'r' }
    expect(
      errorResponse('1', meta, 'runtime_unsupported', 'Update Orca on this host.').error
    ).toEqual({
      code: 'runtime_unsupported',
      message: 'Update APIMes on this host.'
    })
  })
})
