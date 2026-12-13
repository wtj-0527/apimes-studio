import { timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { orcaHeaderName } from '../../branding/apimes-machine-names'

export function isMatchingAgentHookToken(
  headerValue: string | string[] | undefined,
  expectedToken: string
): boolean {
  if (typeof headerValue !== 'string' || !expectedToken) {
    return false
  }
  const actual = Buffer.from(headerValue, 'utf8')
  const expected = Buffer.from(expectedToken, 'utf8')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** The request carries this listener's hook token, in this app's header (APIMes fork layer). */
export function hookRequestTokenMatches(
  headers: IncomingHttpHeaders,
  expectedToken: string
): boolean {
  return isMatchingAgentHookToken(headers[orcaHeaderName('x-orca-agent-hook-token')], expectedToken)
}
