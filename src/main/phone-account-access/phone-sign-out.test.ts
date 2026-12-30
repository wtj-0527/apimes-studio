// What the computer asks of Orca Cloud when its own sign-in ends.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { leaveAccount } from './leave-account'

vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ isPackaged: () => true })
}))

let root = ''
let requests: string[]
let reply: () => Response
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orca-phone-sign-out-'))
  requests = []
  reply = () => Response.json({ ok: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const fetchImpl: typeof globalThis.fetch = async (input, init) => {
  const token = new Headers(init?.headers).get('authorization')
  requests.push(`${init?.method} ${String(input)} ${token}`)
  return reply()
}
it('leaves an account with the ending sign-in: off the list on its phones', async () => {
  const leave = (flags: Record<string, boolean>) =>
    leaveAccount(
      root,
      {
        accessToken: 'mine',
        refreshToken: 'refresh',
        expiresAt: 1,
        capabilities: { flags, refreshedAt: 1 }
      },
      fetchImpl
    )
  await leave({})
  expect(requests).toEqual([])
  reply = () => {
    throw new TypeError('fetch failed')
  }
  await leave({ 'mobile.signInWithPass': true })
  expect(requests).toEqual(['DELETE https://connector.orca.dev/v1/computers/this Bearer mine'])
})
