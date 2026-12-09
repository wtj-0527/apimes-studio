import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../../../shared/branding/mes-fork-mode'

const web = vi.hoisted(() => ({ client: false }))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => web.client
}))

import { mesProviderSections } from './ApimesAccountsSection'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => {
  setMesUpstreamTestMode(true)
  web.client = false
})

const upstream = [<div key="claude" />, null, <div key="codex" />]

it('lists APIMes first, then every upstream provider section', () => {
  const sections = mesProviderSections(upstream)
  expect(sections.map((section) => section?.key ?? null)).toEqual([
    'apimes',
    'claude',
    null,
    'codex'
  ])
})

it('shows only upstream sections in the web client and upstream mode', () => {
  web.client = true
  expect(mesProviderSections(upstream).map((s) => s?.key ?? null)).toEqual([
    'claude',
    null,
    'codex'
  ])
  web.client = false
  setMesUpstreamTestMode(true)
  expect(mesProviderSections(upstream).map((s) => s?.key ?? null)).toEqual([
    'claude',
    null,
    'codex'
  ])
})
