// APIMes fork layer: proves to APIMes that this is the official APIMes Studio app on a genuine device
// (iOS App Attest, Android hardware key attestation) and keeps the day-long app token APIMes
// returns. The relay asks for it (header x-apimes-app-token) when APIMes requires official apps;
// without one the relay refuses the phone with 4429 app-attestation-required. LAN pairing never
// needs it.

import * as z from 'zod'
import { createListenerSet } from '../../../src/shared/collections/listener-set'

export const APIMES_APP_ATTEST_URL = 'https://www.apimes.com/api/v1/studio-cloud/v1/app/attest'

/** Renew this long before the token expires (tokens last 24 hours). */
const RENEW_BEFORE_MS = 2 * 60 * 60 * 1000
const TRANSIENT_DELAYS = [2_000, 5_000, 15_000, 40_000, 60_000]
/** Until failures span this long the check counts as still connecting: five quick tries, or two that time out. */
const REPORT_AFTER_MS = 60_000
/** Apple and the keystore set no deadline of their own; a lost callback must not end the retries. */
const PROOF_TIMEOUT_MS = 20_000
const RETRY_AFTER_MS = 30 * 60 * 1000
const REQUEST_TIMEOUT_MS = 15_000

export type StoredAppToken = { token: string; expiresAt: number }

export type AttestationNative =
  | {
      platform: 'ios'
      attest: (challenge: string) => Promise<{ keyId: string; attestation: string }>
    }
  | { platform: 'android'; attest: (challenge: string) => Promise<string[]> }

export type AppAttestationDeps = {
  /** Null where the platform cannot attest. */
  native: AttestationNative | null
  appVersion: string | null
  fetch: typeof fetch
  now: () => number
  load: () => Promise<unknown>
  save: (token: StoredAppToken | null) => Promise<void>
  subscribeForeground: (onForeground: () => void) => () => void
}

export type AppCheckStatus =
  | 'not started'
  | 'pending'
  | 'success'
  | 'network failure'
  | 'service failure ERR_APP_ATTEST_SERVER_UNAVAILABLE'
  | 'service failure 400 challenge_expired'
  | 'service failure invalid_response'
  | 'service failure proof_timeout'
  | 'device failure ERR_APP_ATTEST_KEY'
  | 'device failure ERR_APP_ATTEST'
  | 'device failure ERR_KEY_ATTESTATION'
  | `rejected ${number}`

class CheckFailure extends Error {
  constructor(
    readonly status: AppCheckStatus,
    readonly retryAfterMs = 0
  ) {
    super(status)
  }
}

/** A failure another try can heal, unlike a refusal or a device that cannot prove itself. */
export function isTransientAppCheck(status: AppCheckStatus): boolean {
  return status === 'network failure' || status.startsWith('service failure ')
}

function retryAfterMs(reply: Response): number {
  const seconds = Number(reply.headers.get('retry-after'))
  return Number.isFinite(seconds) ? Math.min(Math.max(0, seconds) * 1000, RETRY_AFTER_MS) : 0
}

function withProofDeadline<T>(proof: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    proof,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new CheckFailure('service failure proof_timeout')),
        PROOF_TIMEOUT_MS
      )
    })
  ]).finally(() => clearTimeout(timer))
}

async function deviceProof(native: AttestationNative, challenge: string) {
  try {
    if (native.platform === 'android') {
      return { chain: await withProofDeadline(native.attest(challenge)) }
    }
    const { keyId, attestation } = await withProofDeadline(native.attest(challenge))
    return { key_id: keyId, attestation }
  } catch (error) {
    if (error instanceof CheckFailure) {
      throw error
    }
    if (native.platform === 'android') {
      throw new CheckFailure('device failure ERR_KEY_ATTESTATION')
    }
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
    if (code === 'ERR_APP_ATTEST_SERVER_UNAVAILABLE') {
      throw new CheckFailure('service failure ERR_APP_ATTEST_SERVER_UNAVAILABLE')
    }
    throw new CheckFailure(
      code === 'ERR_APP_ATTEST_KEY'
        ? 'device failure ERR_APP_ATTEST_KEY'
        : 'device failure ERR_APP_ATTEST'
    )
  }
}

export type AppAttestation = {
  status: () => AppCheckStatus
  /** No token yet, but the check is running or retrying and has not failed for long. */
  retrying: () => boolean
  /** The latest failure of this launch, kept after recovery so a report can name it. */
  lastFailure: () => { status: AppCheckStatus; at: number } | null
  /** Hears every change to the token, status or retrying. */
  subscribe: (listener: () => void) => () => void
  start: () => void
  /** The current app token, or null (none yet, expired, or this device cannot attest). */
  token: () => string | null
  /** Attests now unless the token is fresh; resolves when done. */
  refresh: (force?: boolean) => Promise<void>
}

const StoredSchema = z.object({ token: z.string().min(1), expiresAt: z.number() })
const ChallengeSchema = z.looseObject({ challenge: z.string().min(1) })
const AnswerSchema = z.looseObject({ token: z.string().min(1), expires_at: z.string() })

function parseStored(value: unknown): StoredAppToken | null {
  const parsed = StoredSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function createAppAttestation(deps: AppAttestationDeps): AppAttestation {
  let current: StoredAppToken | null = null
  let loaded = false
  let started = false
  let inFlight: Promise<void> | null = null
  let status: AppCheckStatus = 'not started'
  let retryAt = 0
  let serverRetryAt = 0
  let failures = 0
  let failingSince: number | null = null
  let lastFailure: { status: AppCheckStatus; at: number } | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<void> | undefined
  let lastForced = -Infinity

  const listeners = createListenerSet()
  const token = (): string | null =>
    current !== null && current.expiresAt > deps.now() ? current.token : null
  const fresh = (): boolean => current !== null && current.expiresAt - deps.now() > RENEW_BEFORE_MS

  const request = async (path: string, init?: RequestInit): Promise<unknown> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const reply = await deps.fetch(`${APIMES_APP_ATTEST_URL}${path}`, {
        ...init,
        signal: controller.signal
      })
      if (!reply.ok) {
        if (reply.status >= 400 && reply.status < 500 && ![408, 429].includes(reply.status)) {
          if (reply.status === 400 && path === '') {
            const body: unknown = await reply.json().catch(() => null)
            if (
              typeof body === 'object' &&
              body !== null &&
              'error' in body &&
              body.error === 'challenge_expired'
            ) {
              throw new CheckFailure('service failure 400 challenge_expired')
            }
          }
          throw new CheckFailure(`rejected ${reply.status}`)
        }
        throw new CheckFailure('network failure', retryAfterMs(reply))
      }
      return await reply.json()
    } catch (error) {
      if (error instanceof CheckFailure) {
        throw error
      }
      throw new CheckFailure(
        error instanceof SyntaxError ? 'service failure invalid_response' : 'network failure'
      )
    } finally {
      clearTimeout(timer)
    }
  }

  const attest = async (): Promise<void> => {
    const native = deps.native
    if (!native || !deps.appVersion) {
      return
    }
    const challengeReply = await request('/challenge', { cache: 'no-store' })
    const { challenge } = ChallengeSchema.parse(challengeReply)
    const proof = await deviceProof(native, challenge)
    const reply = await request('', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        platform: native.platform,
        challenge,
        app_version: deps.appVersion,
        ...proof
      })
    })
    const body = AnswerSchema.parse(reply)
    const expiresAt = Date.parse(body.expires_at)
    if (!Number.isFinite(expiresAt) || expiresAt <= deps.now()) {
      throw new Error('bad attest answer')
    }
    current = { token: body.token, expiresAt }
    status = 'success'
    failures = 0
    failingSince = null
    retryAt = 0
    listeners.notify()
    await deps.save(current).catch(() => {})
  }

  // A dial can ask before start() runs: read the stored token first, never attest over a good one.
  const load = (): Promise<void> => {
    loading ??= deps
      .load()
      .then((stored) => {
        current ??= parseStored(stored)
        if (token() !== null) {
          status = 'success'
        }
      })
      .catch(() => {})
      .finally(() => {
        loaded = true
        listeners.notify()
      })
    return loading
  }

  const refresh = (force = false): Promise<void> => {
    if (!loaded) {
      return load().then(() => refresh(force))
    }
    if (force && isTransientAppCheck(status)) {
      // The user came back or the network moved: earlier failures say nothing about this try.
      failures = 0
      failingSince = null
      listeners.notify()
    }
    if (inFlight) {
      return inFlight
    }
    const now = deps.now()
    const canExpedite =
      force && isTransientAppCheck(status) && now >= serverRetryAt && now - lastForced >= 15_000
    if ((!force && fresh()) || (now < retryAt && !canExpedite)) {
      return Promise.resolve()
    }
    if (force) {
      lastForced = now
    }
    clearTimeout(retry)
    if (!deps.native || !deps.appVersion) {
      return Promise.resolve()
    }
    // A retry keeps the last failure's name, so a reported error does not flicker with each try.
    if (token() === null && failures === 0) {
      status = 'pending'
    }
    inFlight = attest()
      .catch((error: unknown) => {
        status = error instanceof CheckFailure ? error.status : 'service failure invalid_response'
        lastFailure = { status, at: deps.now() }
        if (status.startsWith('rejected ') || status.startsWith('device failure ')) {
          retryAt = deps.now() + RETRY_AFTER_MS
          return
        }
        const failedAt = deps.now()
        failingSince ??= failedAt
        serverRetryAt = failedAt + (error instanceof CheckFailure ? error.retryAfterMs : 0)
        const delay = Math.max(TRANSIENT_DELAYS[failures++] ?? 60_000, serverRetryAt - failedAt)
        retryAt = failedAt + delay
        if (failures < TRANSIENT_DELAYS.length) {
          retry = setTimeout(() => void refresh(), delay)
        }
      })
      .finally(() => {
        inFlight = null
        listeners.notify()
      })
    return inFlight
  }

  return {
    start() {
      if (started) {
        return
      }
      started = true
      void refresh()
      deps.subscribeForeground(() => {
        if (loaded) {
          void refresh(isTransientAppCheck(status))
        }
      })
    },
    status: () => status,
    retrying: () =>
      deps.native !== null &&
      deps.appVersion !== null &&
      token() === null &&
      (status === 'not started' || status === 'pending' || isTransientAppCheck(status)) &&
      (failingSince === null || deps.now() - failingSince < REPORT_AFTER_MS),
    lastFailure: () => lastFailure,
    subscribe: listeners.subscribe,
    token,
    refresh
  }
}
