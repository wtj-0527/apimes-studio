import { randomUUID } from 'node:crypto'
import { systemPowerGeneration, onSystemResume } from '../power/system-power-lifecycle'
import { mainSessionFetch } from './main-session-fetch'

const account = 'https://cloud.apimes.com'
const services = new Set([
  account,
  'https://relay.apimes.com',
  'https://push.apimes.com',
  'https://connector.apimes.com'
])
const maxRtt = 3000
const refreshAfter = 15 * 60_000
type Sample = { time: number; tick: number; generation: number }
let sample: Sample | undefined
let pending: Promise<void> | undefined
let retryAt = 0
let enabled = false

export function serverNow(): number {
  if (!sample || sample.generation !== systemPowerGeneration()) {
    return Date.now()
  }
  const elapsed = performance.now() - sample.tick
  return elapsed >= 0 && elapsed < 2 * refreshAfter ? Math.round(sample.time + elapsed) : Date.now()
}

// A separate request keeps challenge timestamps outside the trust boundary.
async function measure(generation: number): Promise<void> {
  const url = `${account}/v1/desktop/auth/session?clock=${randomUUID()}`
  const start = performance.now()
  const response = await mainSessionFetch(url, {
    method: 'HEAD',
    redirect: 'error',
    signal: AbortSignal.timeout(maxRtt),
    headers: { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' }
  })
  const tick = performance.now()
  const rtt = tick - start
  if (
    generation !== systemPowerGeneration() ||
    rtt < 0 ||
    rtt > maxRtt ||
    response.redirected ||
    (response.url && response.url !== url) ||
    ![200, 204, 401, 403, 404, 405].includes(response.status)
  ) {
    return
  }
  const h = response.headers
  if (
    h.has('age') ||
    h.has('warning') ||
    ['cache-status', 'x-cache', 'cf-cache-status', 'x-proxy-cache'].some((key) =>
      /hit|stale|revalidated|updating/i.test(h.get(key) ?? '')
    )
  ) {
    return
  }
  const date = h.get('date')
  const time = Date.parse(date ?? '')
  if (!Number.isFinite(time) || new Date(time).toUTCString() !== date) {
    return
  }
  // HTTP dates truncate to seconds. Estimate the midpoint of that second and of the trip.
  sample = { time: time + 500 + rtt / 2, tick, generation }
}

export async function ensureServerClock(origin: string): Promise<void> {
  if (!services.has(origin)) {
    return
  }
  enabled = true
  const generation = systemPowerGeneration()
  const tick = performance.now()
  if (sample?.generation === generation && tick - sample.tick < refreshAfter) {
    return
  }
  if (pending) {
    return pending
  }
  if (tick < retryAt) {
    return
  }
  retryAt = tick + 10_000
  const request = measure(generation)
    .catch(() => undefined)
    .finally(() => {
      if (pending === request) {
        pending = undefined
      }
    })
  pending = request
  return request
}

export async function refreshServerClock(): Promise<void> {
  if (enabled) {
    await ensureServerClock(account)
  }
}

onSystemResume(() => {
  retryAt = 0
  pending = undefined
  if (enabled) {
    void ensureServerClock(account)
  }
})
