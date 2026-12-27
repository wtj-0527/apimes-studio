export type DesktopAuthority = {
  blockedWatch?(): void
  disabled?(): boolean
  enabled(): boolean
  request(
    action: 'renew' | 'watch',
    body: object,
    id: string,
    signal: AbortSignal
  ): Promise<unknown>
}
export class AuthorizationUnavailable extends Error {
  constructor(
    readonly retryMs = 0,
    readonly uncertain = false,
    readonly unreadable = false
  ) {
    super('authorization_unavailable')
  }
}
// Without a complete response nothing was decided. Only requests that this side refused to send,
// or stopped at a redirect, are final.
export function requestFailure(error: unknown) {
  const refused =
    !(error instanceof Error) ||
    (error instanceof TypeError && error.message !== 'fetch failed') ||
    error.message.startsWith('Attempted to redirect')
  return refused ? error : new AuthorizationUnavailable()
}
async function completeBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => {
    throw new AuthorizationUnavailable()
  })
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const denials = new Map([
  [401, ['invalid_token', 'account_inactive']],
  [402, ['studio_plan_required', 'relay_daily_limit']],
  [403, ['forbidden', 'invalid_proof', 'desktop_disabled']],
  [409, ['conflict', 'device_limit']],
  [410, ['revoked', 'expired']]
])
export function checkAuthorizationResponse(status: number, body: unknown, retry = '') {
  const data = body && typeof body === 'object' ? body : undefined
  if (status >= 400) {
    const reason = data && 'error' in data ? data.error : undefined
    if (typeof reason === 'string' && denials.get(status)?.includes(reason)) {
      throw new Error(reason === 'revoked' ? 'revoked' : 'authorization_denied')
    }
    const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
    throw new AuthorizationUnavailable(
      Math.min(2147483647, Math.max(0, delay || 0)),
      status < 500 && status !== 429
    )
  }
  if (
    data &&
    !('error' in data) &&
    (status === 202
      ? 'pending' in data && data.pending === true
      : status === 200 && !('pending' in data))
  ) {
    return
  }
  throw new Error('invalid_authorization')
}
export async function authorizationBody(response: Response) {
  if (response.status === 429 || response.status >= 500) {
    void response.body?.cancel().catch(() => {})
    checkAuthorizationResponse(
      response.status,
      undefined,
      response.headers.get('retry-after') ?? ''
    )
  }
  const body = await completeBody(response)
  // No JSON value parses to undefined, so this answer was empty or cut short and decided nothing.
  if (response.status === 200 && body === undefined) {
    throw new AuthorizationUnavailable(0, false, true)
  }
  checkAuthorizationResponse(response.status, body, response.headers.get('retry-after') ?? '')
  return body
}

export async function leaseBody(response: Response) {
  if (response.status === 429 || response.status >= 500) {
    return authorizationBody(response)
  }
  const body = await completeBody(response)
  if (response.status === 200) {
    if (
      body &&
      typeof body === 'object' &&
      'ticket' in body &&
      typeof body.ticket === 'string' &&
      body.ticket &&
      !('error' in body)
    ) {
      return body
    }
    throw new Error('invalid_proof')
  }
  const reason = body && typeof body === 'object' && 'error' in body ? body.error : undefined
  if (
    typeof reason === 'string' &&
    (denials.get(response.status)?.includes(reason) ||
      (reason === 'peer_offline' && response.status >= 400))
  ) {
    throw new Error(reason)
  }
  return checkAuthorizationResponse(
    response.status,
    undefined,
    response.headers.get('retry-after') ?? ''
  )
}
