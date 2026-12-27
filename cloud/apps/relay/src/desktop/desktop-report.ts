import type { RelayConfig } from '../config.js'
export class DeviceLimit extends Error {}
export class DesktopReportError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
    readonly status = 0,
    readonly retryMs = 0,
    // One of the known error codes, never other text from the answer.
    override readonly cause?: string
  ) {
    super(message)
  }
}
export const temporary = (error: unknown) =>
  error instanceof DesktopReportError
    ? !error.permanent
    : error instanceof TypeError ||
      (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
const known: Record<number, string[]> = {
  // invalid_token here means the relay's own secret was refused, not a session.
  401: ['account_inactive'],
  402: ['studio_plan_required', 'relay_daily_limit'],
  403: ['forbidden', 'invalid_proof', 'desktop_disabled'],
  409: ['conflict', 'device_limit'],
  410: ['revoked', 'expired']
}
const codes = new Set([...Object.values(known).flat(), 'invalid_token', 'rate_limited'])
function permanentStatus(status: number, error: unknown) {
  return typeof error === 'string' && known[status]?.includes(error) === true
}
function retryDelay(value: string) {
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Math.min(2147483647, Math.max(0, ms || 0))
}
export async function postDesktop(
  api: NonNullable<RelayConfig['accountReport']>,
  continuity: boolean,
  action: 'consume' | 'watch',
  body: object,
  signal?: AbortSignal
) {
  const response = await fetch(new URL(`./desktop-${action}`, api.url), {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${api.secret}`, 'content-type': 'application/json' },
    body: JSON.stringify(continuity ? { ...body, desktopRenewV1: true } : body),
    signal: AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(action === 'watch' ? 13000 : 4000)
    ])
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null
    if (
      continuity &&
      action === 'consume' &&
      response.status === 409 &&
      body?.error === 'device_limit'
    ) {
      throw new DeviceLimit()
    }
    throw new DesktopReportError(
      'desktop denied',
      permanentStatus(response.status, body?.error),
      response.status,
      retryDelay(response.headers.get('retry-after') ?? ''),
      codes.has(String(body?.error)) ? String(body?.error) : undefined
    )
  }
  const result = (await response.json()) as {
    serverNow: number
    revoked?: { grantId: string; revision: number }[]
    suspended?: { grantId: string; revision: number }[]
  }
  if (!Number.isSafeInteger(result.serverNow)) {
    throw new DesktopReportError('invalid time', false)
  }
  return result
}
