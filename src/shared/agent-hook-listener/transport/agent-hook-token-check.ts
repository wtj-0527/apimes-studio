import { timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { orcaHeaderNames } from '../../branding/mes-machine-names'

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

/** The hook token a request carries: this app's header, or Orca's from hooks written before the
 *  rename (they are rewritten on the next install). */
export function agentHookTokenHeader(headers: IncomingHttpHeaders): string | string[] | undefined {
  for (const name of orcaHeaderNames('x-orca-agent-hook-token')) {
    if (headers[name] !== undefined) {
      return headers[name]
    }
  }
  return undefined
}
