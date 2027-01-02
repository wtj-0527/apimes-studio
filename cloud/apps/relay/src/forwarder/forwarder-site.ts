import type { RelayConfig } from '../config.js'
export const SITE_TIMEOUT_MS = 9_000
export async function askSite(
  api: RelayConfig['accountReport'],
  path: string,
  body: object,
  keep: (answer: Record<string, unknown>) => object,
  /** For an answer that could not write the usage down but still says whom to serve. */
  keepPolicy?: (policy: Record<string, unknown>) => object
): Promise<Response> {
  if (!api) {
    return Response.json({ error: 'not_configured' }, { status: 503 })
  }
  try {
    const response = await fetch(new URL(path, api.url), {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${api.secret}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SITE_TIMEOUT_MS)
    })
    if (!response.ok) {
      const { policy } = (await response.json()) as { policy?: Record<string, unknown> }
      return Response.json({ error: 'site_unavailable', policy: policy && keepPolicy?.(policy) }, { status: 502 })
    }
    return Response.json(keep((await response.json()) as Record<string, unknown>))
  } catch {
    return Response.json({ error: 'site_unavailable' }, { status: 502 })
  }
}
