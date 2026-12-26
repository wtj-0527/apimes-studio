import type { RelayConfig } from '../config.js'
export class DeviceLimit extends Error {}
export class DesktopReportError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message)
  }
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
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(13000)])
      : AbortSignal.timeout(4000)
  })
  if (!response.ok) {
    if (
      continuity &&
      action === 'consume' &&
      response.status === 409 &&
      ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error ===
        'device_limit'
    ) {
      throw new DeviceLimit()
    }
    throw new DesktopReportError('desktop denied', response.status >= 400 && response.status < 500)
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
