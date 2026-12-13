// APIMes fork layer: proves to APIMes that this is the official APIMes Studio app on a genuine device
// (iOS App Attest, Android hardware key attestation) and keeps the day-long app token APIMes
// returns. The relay asks for it (header x-apimes-app-token) when APIMes requires official apps;
// without one the relay refuses the phone with 4429 app-attestation-required. LAN pairing never
// needs it. Failures are quiet: the next launch or foreground tries again.

import * as z from 'zod'

export const APIMES_APP_ATTEST_URL = 'https://www.apimes.com/api/v1/studio-cloud/v1/app/attest'

/** Renew this long before the token expires (tokens last 24 hours). */
const RENEW_BEFORE_MS = 2 * 60 * 60 * 1000
/** After a failure, wait this long before trying again on foreground. */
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

export type AppAttestation = {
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
  let lastFailure = Number.NEGATIVE_INFINITY

  const fresh = (): boolean => current !== null && current.expiresAt - deps.now() > RENEW_BEFORE_MS

  const request = async (path: string, init?: RequestInit): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      return await deps.fetch(`${APIMES_APP_ATTEST_URL}${path}`, {
        ...init,
        signal: controller.signal
      })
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
    if (!challengeReply.ok) {
      throw new Error(`challenge ${challengeReply.status}`)
    }
    const { challenge } = ChallengeSchema.parse(await challengeReply.json())
    const proof =
      native.platform === 'ios'
        ? await native
            .attest(challenge)
            .then(({ keyId, attestation }) => ({ key_id: keyId, attestation }))
        : { chain: await native.attest(challenge) }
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
    if (!reply.ok) {
      throw new Error(`attest ${reply.status}`)
    }
    const body = AnswerSchema.parse(await reply.json())
    const expiresAt = Date.parse(body.expires_at)
    if (!Number.isFinite(expiresAt)) {
      throw new Error('bad attest answer')
    }
    current = { token: body.token, expiresAt }
    await deps.save(current)
  }

  const refresh = (force = false): Promise<void> => {
    if (inFlight) {
      return inFlight
    }
    if (!force && (fresh() || deps.now() - lastFailure < RETRY_AFTER_MS)) {
      return Promise.resolve()
    }
    inFlight = attest()
      .catch(() => {
        lastFailure = deps.now()
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  return {
    start() {
      if (started) {
        return
      }
      started = true
      void deps
        .load()
        .then((stored) => {
          current ??= parseStored(stored)
        })
        .catch(() => {})
        .finally(() => {
          loaded = true
          void refresh()
        })
      deps.subscribeForeground(() => {
        if (loaded) {
          void refresh()
        }
      })
    },
    token() {
      return current !== null && current.expiresAt > deps.now() ? current.token : null
    },
    refresh
  }
}
