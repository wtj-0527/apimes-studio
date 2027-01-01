// APIMes fork layer: tells APIMes the app is running (admin page 「Studio App」: online devices,
// active installs and users, active time). One small POST every few minutes while the app runs:
// the install's random id (settings.telemetry.installId), app version, platform, arch and OS
// name, and the APIMes device key when signed in, so the beat belongs to that account; for the
// admin page's risk signals also a salted hash of the OS machine id (the same one signing in sends)
// and the SHA-256 of the app's code archive (official build or not). Nothing about projects or
// chats. The answer may require an update (apimes-update-required.ts); the app then blocks until it
// updates. Off with DO_NOT_TRACK=1 or APIMES_STUDIO_NO_HEARTBEAT=1,
// and in development builds.

import { desktopStats, type DesktopStats } from '../desktop-remote/desktop-stats'
import { phoneStats, type PhoneStats } from '../p2p/phone-stats'
import { isPlainRecord } from '#shared/validation/plain-record'
import {
  parseUpdateRequired,
  type ApimesUpdateRequired
} from '../../../shared/apimes/apimes/apimes-update-required'

export const HEARTBEAT_PATH = '/api/v1/studio-cloud/v1/app/heartbeat'
/** Used until the server names its own interval (every answer carries next_beat_seconds). */
export const DEFAULT_BEAT_MS = 5 * 60_000
const MIN_BEAT_MS = 60_000
const MAX_BEAT_MS = 60 * 60_000
/** After a failure the next try waits twice as long, from the beat interval up to this. */
const MAX_BACKOFF_MS = 30 * 60_000
const RATE_LIMITED_MS = 60 * 60_000

export type HeartbeatInfo = {
  app_version: string
  platform: string
  arch: string
  os_version: string
  /** Salted SHA-256 of the OS machine id; absent when the OS gives none. */
  machine_id?: string
  /** SHA-256 of resources/app.asar; absent when unreadable. */
  build_hash?: string
}

export type HeartbeatAnswer = { status: number; body: unknown }

export type HeartbeatDeps = {
  followsStableChannel?: () => boolean
  onStableChannel?: (enabled: boolean) => void | Promise<void>
  stats?: PhoneStats
  desktop?: DesktopStats
  installId: () => string | null | undefined
  apimesKey: () => string | null
  baseUrl: () => string
  info: () => Promise<HeartbeatInfo>
  post: (url: string, body: string, headers: Record<string, string>) => Promise<HeartbeatAnswer>
  schedule: (run: () => void, ms: number) => () => void
  /** Called after every successful beat: what APIMes requires now (null = nothing). */
  onUpdateRequired?: (required: ApimesUpdateRequired | null) => void
  /** APIMes deleted the key this beat was sent with. */
  onDeviceSignedOut?: (key: string) => void
}

const TRUTHY = new Set(['1', 'true', 'yes'])

/** True when the user or the build asks for no heartbeat. */
export function heartbeatDisabled(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean
): boolean {
  const on = (name: string) => TRUTHY.has((env[name] ?? '').trim().toLowerCase())
  return !packaged || on('DO_NOT_TRACK') || on('APIMES_STUDIO_NO_HEARTBEAT')
}

/** The server's next interval, clamped; the default when it named none. */
export function nextBeatMs(body: unknown): number {
  const seconds =
    typeof body === 'object' && body !== null && 'next_beat_seconds' in body
      ? Number(body.next_beat_seconds)
      : Number.NaN
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return DEFAULT_BEAT_MS
  }
  return Math.min(MAX_BEAT_MS, Math.max(MIN_BEAT_MS, Math.round(seconds * 1000)))
}

async function applyChannelReply(reply: unknown, deps: HeartbeatDeps): Promise<void> {
  if (!isPlainRecord(reply) || 'error' in reply) {
    return
  }
  if (reply.update_channel === 'stable') {
    await deps.onStableChannel?.(true)
  } else if (
    !('update_channel' in reply) &&
    typeof reply.next_beat_seconds === 'number' &&
    reply.next_beat_seconds > 0
  ) {
    await deps.onStableChannel?.(false)
  }
}

/** Starts beating now and returns a stop function. Never throws; failures back off. */
export function startApimesAppHeartbeat(deps: HeartbeatDeps): () => void {
  let stopped = false
  let cancel: (() => void) | null = null
  let interval = DEFAULT_BEAT_MS
  let backoff = 0
  let desktopFirst = false

  const next = (ms: number): void => {
    if (!stopped) {
      cancel = deps.schedule(() => void beat(), ms)
    }
  }

  const beat = async (): Promise<void> => {
    cancel = null
    const installId = deps.installId()
    if (stopped || !installId) {
      return
    }
    try {
      const base = {
        install_id: installId,
        ...(await deps.info()),
        ...(deps.followsStableChannel?.() ? { update_channel: 'stable' } : {})
      }
      const stats = deps.stats ?? phoneStats
      let payload = base
      let body = JSON.stringify(payload)
      let batch: string | undefined
      try {
        const snapshot = stats.snapshot()
        const combined = { ...base, ...snapshot }
        let full = JSON.stringify(combined)
        if (Buffer.byteLength(full) > 2048 && combined.phone_routes.types) {
          delete combined.phone_routes.types
          full = JSON.stringify(combined)
        }
        // Older servers reject the entire beat above 2 KiB.
        if (Buffer.byteLength(full) <= 2048) {
          body = full
          payload = combined
          batch = snapshot.p2p?.batch_id
        }
      } catch {
        /* Keep sending the base heartbeat. */
      }
      const desktop = deps.desktop ?? desktopStats
      let desktopBatch: string | undefined
      try {
        const desktop_links = desktop.snapshot()
        if (desktop_links) {
          const full = JSON.stringify({ ...payload, desktop_links })
          if (Buffer.byteLength(full) <= 2048) {
            body = full
            desktopBatch = desktop_links.batch_id
          } else if (desktopFirst || !batch) {
            const standalone = JSON.stringify({ ...base, desktop_links })
            if (Buffer.byteLength(standalone) <= 2048) {
              body = standalone
              desktopBatch = desktop_links.batch_id
              batch = undefined
            }
          }
        }
      } catch {
        /* Preserve the phone batch and base heartbeat. */
      }
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      const key = deps.apimesKey()
      if (key) {
        headers.authorization = `Bearer ${key}`
      }
      const answer = await deps.post(`${deps.baseUrl()}${HEARTBEAT_PATH}`, body, headers)
      if (answer.status >= 200 && answer.status < 300) {
        // Alternate when both pending batches cannot fit in a legacy heartbeat.
        desktopFirst = !!batch && !desktopBatch
        if (batch) {
          stats.acknowledge(batch)
        }
        if (desktopBatch) {
          desktop.acknowledge(desktopBatch)
        }
        interval = nextBeatMs(answer.body)
        backoff = 0
        if (!stopped && installId === deps.installId()) {
          await applyChannelReply(answer.body, deps)
        }
        deps.onUpdateRequired?.(parseUpdateRequired(answer.body))
        if (key && isPlainRecord(answer.body) && answer.body.device_signed_out === true) {
          deps.onDeviceSignedOut?.(key)
        }
        next(interval)
        return
      }
      if (answer.status === 429) {
        next(RATE_LIMITED_MS)
        return
      }
      // 400 means this build sends something the server refuses: stop rather than retry forever.
      if (answer.status === 400) {
        stopped = true
        return
      }
    } catch {
      // Offline or APIMes unreachable: try again later.
    }
    backoff = Math.min(MAX_BACKOFF_MS, backoff ? backoff * 2 : interval)
    next(backoff)
  }

  void beat()
  return () => {
    stopped = true
    cancel?.()
    cancel = null
  }
}
