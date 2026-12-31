import { expect, it, vi } from 'vitest'
import { orcaUrlScheme } from '#shared/branding/apimes-machine-names'
import type { OrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-store'
import { DeepLinkState } from '../../startup/deep-link-state'
import { proveAccountEmailByInvite } from './account-email-verification'

vi.mock('../../network/main-session-fetch', () => ({ mainSessionFetch: vi.fn() }))

const TOKEN = `sci_${'aB3_-'.repeat(8)}xyz`

const json = (status: number, body: object) => () => Response.json(body, { status })

async function prove(answer: () => Response, emailVerified: boolean | undefined) {
  const sent: unknown[] = []
  const { status } = await proveAccountEmailByInvite({
    call: async (operation) => ({
      status: 'ok',
      value: await operation(
        'access',
        'https://auth.test',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these calls never read the session.
        {} as OrcaCloudSession
      )
    }),
    token: TOKEN,
    refreshAccount: async () => {},
    emailVerified: () => emailVerified,
    fetchImpl: async (url, init) => {
      sent.push([url, init?.body])
      return answer()
    }
  })
  expect(sent).toEqual([
    ['https://auth.test/v1/desktop/auth/email-verification/invite', `{"token":"${TOKEN}"}`]
  ])
  return status
}

it('reads every answer of the invite route, and of a server without it', async () => {
  expect(await prove(json(200, { verified: true }), false)).toBe('verified')
  expect(await prove(json(400, { error: 'invite_invalid' }), false)).toBe('link-ended')
  expect(await prove(json(410, { error: 'invite_expired' }), false)).toBe('link-ended')
  expect(await prove(json(409, { error: 'invite_used' }), false)).toBe('link-ended')
  // The first answer was lost, but it counted.
  expect(await prove(json(409, { error: 'invite_used' }), true)).toBe('verified')
  // Another account's link never passes as this verified account's.
  expect(await prove(json(403, { error: 'wrong_account' }), true)).toBe('wrong-account')
  expect(await prove(json(403, { error: 'disabled' }), false)).toBe('disabled')
  expect(await prove(json(503, { error: 'unavailable' }), false)).toBe('failed')
  expect(await prove(() => new Response('slow down', { status: 429 }), false)).toBe('too-often')
  const missing = () => new Response('<html>', { status: 404 })
  expect(await prove(missing, false)).toBe('unsupported')
  expect(await prove(missing, undefined)).toBe('verified')
  expect(await prove(() => new Response('<html>', { status: 200 }), false)).toBe('unsupported')
})

it('takes an invite link only with a whole token, once, and never as a bot', () => {
  const links = new DeepLinkState()
  const url = `${orcaUrlScheme()}://bot/invite`
  expect(links.capture([`${url}?t=${TOKEN}`])).toBe(true)
  expect(links.consumeInvite()).toEqual({ token: TOKEN })
  expect(links.consumeInvite()).toBeNull()
  for (const bad of ['', '?t=', `?t=${TOKEN}x`, `?t=${TOKEN.slice(4)}`, `#t=${TOKEN}`]) {
    expect(links.accepts(url + bad)).toBe(false)
  }
})
