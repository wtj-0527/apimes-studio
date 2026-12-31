import { expect } from 'vitest'

// A small sign-in service with the real one's rules for codes and refresh tokens.
export const requests: string[] = []
export const shown: { path: string; device?: { machineId?: string } }[] = []
export const signedOut: string[] = []
export const service = {
  online: true,
  codes: new Map<string, { state: string }>(),
  refreshToken: '',
  ended: false,
  spent: new Map<string, number>(),
  /** The token of the last refresh whose answer never came. */
  lost: '',
  issued: 0,
  beforeRefreshAnswer: async (): Promise<void> => {},
  beforeSessionAnswer: async (): Promise<void> => {},
  signOutAnswer: () => Response.json({ ok: true }),
  seenRefusal: () => refused('invalid_token'),
  deletionAnswer: async (_init?: RequestInit): Promise<Response> => refused('invalid_token')
}

function issue(): Response {
  service.issued += 1
  service.refreshToken = `refresh-${service.issued}`
  return Response.json({
    accessToken: `access-${service.issued}`,
    refreshToken: service.refreshToken,
    expiresAt: Date.now() + 60 * 60_000,
    cloud: { userId: 'usr_alex', email: 'alex@example.com' },
    phonePass: { token: `pass-${service.issued}`, expiresAt: Date.now() + 135 * 60_000 }
  })
}

export const refused = (error: string, status = 401) => Response.json({ error }, { status })

export async function answer(url: string, init?: RequestInit): Promise<Response> {
  const route = new URL(url).pathname
  expect(route).toMatch(
    /^\/v1\/desktop\/(auth\/(clients\/apimes-studio-mobile|session|refresh|logout|seen)|account\/deletion)$/
  )
  const path = route.replace(/^\/v1\/desktop\/(auth\/)?/, '')
  expect(init?.redirect).toBe('error')
  requests.push(path)
  if (!service.online) {
    throw new TypeError('Network request failed')
  }
  const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}')
  if (['session', 'refresh', 'seen'].includes(path)) {
    shown.push({ path, device: body.device })
  }
  if (path === 'clients/apimes-studio-mobile') {
    return Response.json({ clientId: 'apimes-studio-mobile' })
  }
  if (path === 'session') {
    const code = service.codes.get(body.code)
    service.codes.delete(body.code)
    service.ended = false
    const session = code?.state === body.state ? issue() : refused('invalid_code')
    await service.beforeSessionAnswer()
    return session
  }
  if (path === 'refresh') {
    const age = Date.now() - (service.spent.get(body.refreshToken) ?? 0)
    if (service.lost === body.refreshToken && age <= 60_000) {
      service.refreshToken = body.refreshToken
    } else if (service.spent.has(body.refreshToken)) {
      service.ended = true
    }
    if (service.ended || body.refreshToken !== service.refreshToken) {
      return refused('invalid_refresh_token')
    }
    if (!service.spent.has(body.refreshToken)) {
      service.spent.set(body.refreshToken, Date.now())
    }
    service.lost = ''
    const next = issue()
    await service.beforeRefreshAnswer()
    return next
  }
  if (path === 'seen') {
    const { authorization } = Object.fromEntries(new Headers(init?.headers))
    const live = !service.ended && authorization === `Bearer access-${service.issued}`
    return live ? Response.json({ ok: true }) : service.seenRefusal()
  }
  if (path === 'account/deletion') {
    return service.deletionAnswer(init)
  }
  service.ended = true
  signedOut.push(body.refreshToken)
  return service.signOutAnswer()
}
