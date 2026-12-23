import { randomUUID } from 'node:crypto'
import {
  systemPowerGeneration,
  onSystemResume,
  isBackgroundRefreshSuspended
} from '../power/system-power-lifecycle'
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
type Sample = { time: number; tick: number; generation: number; offset: number }
let sample: Sample | undefined
let pending: Promise<void> | undefined
let retryAt = 0
let enabled = false
let retryDelay = 10_000
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

export function onServerClockChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notifyClockChange(): void {
  const snapshot = Array.from(listeners)
  for (const listener of snapshot) {
    try {
      listener()
    } catch (error) {
      console.error('[clock] Failed to reschedule deadline', error)
    }
  }
}

function scheduleProbe(delay: number): void {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (!isBackgroundRefreshSuspended()) {
      void ensureServerClock(account)
    }
  }, delay)
  timer.unref?.()
}

export function serverNow(): number {
  if (!sample) {
    return Date.now()
  }
  const elapsed = performance.now() - sample.tick
  // Monotonic time may stop during sleep. Bridge the gap until the wake probe succeeds.
  return sample.generation === systemPowerGeneration() && elapsed >= 0
    ? Math.round(sample.time + elapsed)
    : Date.now() + sample.offset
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
  const estimate = Math.round(time + 500 + rtt / 2)
  sample = { time: estimate, tick, generation, offset: estimate - Date.now() }
}

export async function ensureServerClock(origin: string): Promise<void> {
  if (!services.has(origin)) {
    return
  }
  enabled = true
  const generation = systemPowerGeneration()
  const tick = performance.now()
  if (sample?.generation === generation && tick - sample.tick < refreshAfter) {
    scheduleProbe(Math.ceil(refreshAfter - (tick - sample.tick)))
    return
  }
  if (pending) {
    return pending
  }
  if (tick < retryAt) {
    scheduleProbe(Math.ceil(retryAt - tick))
    return
  }
  const previous = sample
  clearTimeout(timer)
  const request = measure(generation)
    .catch(() => undefined)
    .finally(() => {
      if (pending !== request) {
        return
      }
      pending = undefined
      if (generation !== systemPowerGeneration()) {
        return
      }
      if (previous !== sample) {
        retryAt = 0
        retryDelay = 10_000
        scheduleProbe(refreshAfter)
        notifyClockChange()
      } else {
        retryAt = performance.now() + 10_000
        scheduleProbe(retryDelay)
        retryDelay = Math.min(retryDelay * 2, 5 * 60_000)
        if (previous?.generation !== generation) {
          notifyClockChange()
        }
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

export function resetServerClockForTests(): void {
  enabled = false
  sample = undefined
  resetProbe()
}

function resetProbe(): void {
  clearTimeout(timer)
  retryDelay = 10_000
  retryAt = 0
  pending = undefined
}

onSystemResume(() => {
  resetProbe()
  if (enabled) {
    void ensureServerClock(account)
  } else {
    notifyClockChange()
  }
})
