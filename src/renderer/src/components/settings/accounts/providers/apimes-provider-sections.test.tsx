import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../../shared/branding/apimes-fork-mode'

const web = vi.hoisted(() => ({ client: false }))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => web.client
}))

import { apimesProviderSections } from './ApimesAccountsSection'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => {
  setApimesUpstreamTestMode(true)
  web.client = false
})

const upstream = [<div key="claude" />, null, <div key="codex" />]

it('lists APIMes first, then every upstream provider section', () => {
  const sections = apimesProviderSections(upstream)
  expect(sections.map((section) => section?.key ?? null)).toEqual([
    'apimes',
    'claude',
    null,
    'codex'
  ])
})

it('shows only upstream sections in the web client and upstream mode', () => {
  web.client = true
  expect(apimesProviderSections(upstream).map((s) => s?.key ?? null)).toEqual([
    'claude',
    null,
    'codex'
  ])
  web.client = false
  setApimesUpstreamTestMode(true)
  expect(apimesProviderSections(upstream).map((s) => s?.key ?? null)).toEqual([
    'claude',
    null,
    'codex'
  ])
})
