import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import {
  orcaCallbackReceivedPage,
  orcaCallbackSuccessPage,
  orcaCloudCallbackOutcome
} from '../orca-profiles/cloud-auth/profile-cloud-callback-page'
import { errorResponse } from '../runtime/rpc/responses/rpc-response'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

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
      'APIMes Studio stopped waiting for this sign-in. Return to APIMes Studio to sign in again.'
    )
  })

  it('runtime RPC errors reach the phone, web and CLI rebranded', () => {
    const meta = { runtimeId: 'r' } as never
    expect(
      errorResponse('1', meta, 'runtime_unsupported', 'Update Orca on this host.').error
    ).toEqual({
      code: 'runtime_unsupported',
      message: 'Update APIMes Studio on this host.'
    })
  })
})
