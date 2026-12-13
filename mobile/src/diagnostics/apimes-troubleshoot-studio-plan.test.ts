import { afterEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../src/shared/branding/apimes-fork-mode'
import type { Translate } from '../i18n/mobile-i18n'
import { troubleshootCommonIssues } from './troubleshoot-common-issues'

const t: Translate = (_key, fallback) => fallback

afterEach(() => setApimesUpstreamTestMode(true))

// APIMes: the relay's own limits lead the list; no build says anything about buying (王总 12-10).
it('leads with the relay limits and never mentions a purchase in APIMes Studio', () => {
  setApimesUpstreamTestMode(false)
  const sections = troubleshootCommonIssues(t)
  const ids = sections.map((section) => section.id)
  expect(ids[0]).toBe('studio-plan-limits')
  expect(ids).not.toContain('studio-plan')
  expect(ids).toContain('wifi')
  const text = sections.flatMap((section) => [section.title, ...section.steps]).join('\n')
  expect(text).not.toMatch(/apimes\.com|subscri|renew|购买|订阅/i)
})

it('keeps upstream’s list in upstream mode', () => {
  setApimesUpstreamTestMode(true)
  expect(troubleshootCommonIssues(t)[0].id).toBe('wifi')
})
