import { afterEach, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../src/shared/branding/mes-fork-mode'
import type { Translate } from '../i18n/mobile-i18n'
import { troubleshootCommonIssues } from './troubleshoot-common-issues'

const t: Translate = (_key, fallback) => fallback

afterEach(() => setMesUpstreamTestMode(true))

// Mes: the relay comes with the Studio subscription, so its questions lead the list.
it('leads with the Studio subscription questions in APIMes Studio', () => {
  setMesUpstreamTestMode(false)
  const ids = troubleshootCommonIssues(t).map((section) => section.id)
  expect(ids.slice(0, 2)).toEqual(['studio-plan', 'studio-plan-limits'])
  expect(ids).toContain('wifi')
})

it('keeps upstream’s list in upstream mode', () => {
  setMesUpstreamTestMode(true)
  expect(troubleshootCommonIssues(t)[0].id).toBe('wifi')
})
