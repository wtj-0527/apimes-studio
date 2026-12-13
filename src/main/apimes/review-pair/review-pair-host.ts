// APIMes fork layer: review pairing host. App reviewers pair a phone by pasting a long-lived short
// code (APM-XXXX-XXXX) that an APIMes admin manages (admin page 「Studio App」 → 审核配对码:
// generate, reset, disable, revoke the phones, see every use). This desktop, set up with the
// code's host token, keeps one fresh pairing offer (the same relay link a QR shows, 10 minutes)
// on APIMes; redeeming the code hands that link to the phone once, and the host mints the next.
// The host never learns who redeemed; APIMes logs that. Runs only where a host token is set.

export const REVIEW_PAIR_HOST_SYNC_PATH = '/api/v1/studio-cloud/v1/review-pair/host-sync'
export const DEFAULT_SYNC_MS = 15_000
const MIN_SYNC_MS = 5_000
const MAX_SYNC_MS = 5 * 60_000
const MAX_BACKOFF_MS = 5 * 60_000
const UNAUTHORIZED_MS = 10 * 60_000
/** APIMes stops handing an offer out 90 s before it expires; replace it before then. */
export const REFRESH_BEFORE_EXPIRY_MS = 2 * 60_000
/** A handed-out offer the phone has not used by then was abandoned; replace it. */
export const HANDED_OUT_GRACE_MS = 2 * 60_000
const MAX_TRACKED_PHONES = 200

const TOKEN_RE = /^aprh_[A-Za-z0-9_-]{16,128}$/

/** The host token, or null when this machine is not a review pairing host. */
export function reviewPairHostToken(
  env: Readonly<Record<string, string | undefined>>,
  readTokenFile: () => string | null
): string | null {
  const token = env.APIMES_STUDIO_REVIEW_PAIR_TOKEN?.trim() || readTokenFile()?.trim() || ''
  return TOKEN_RE.test(token) ? token : null
}

export type ReviewOfferStatus = 'pending' | 'paired' | 'gone'

export type ReviewOffer = { deviceId: string; pairingUrl: string; expiresAt: number }

export type ReviewPairHostState = {
  /** The offer this host put on APIMes (at most one). */
  current:
    | (ReviewOffer & {
        uploaded: boolean
        /** When APIMes first reported it handed out; null while still free. */
        handedOutAt: number | null
      })
    | null
  /** Offer device ids that became paired phones, for revoking them on request. */
  paired: string[]
  appliedRevokeGeneration: number
}

export type ReviewPairHostAnswer = { status: number; body: unknown }

export type ReviewPairHostDeps = {
  token: string
  version: string
  baseUrl: () => string
  now: () => number
  /** Mints a new offer, dropping the host's other unused ones; null when pairing is unavailable. */
  mintOffer: () => Promise<ReviewOffer | null>
  offerStatus: (deviceId: string) => ReviewOfferStatus
  /** Revokes the phone paired through this offer (and its key forks). */
  revoke: (deviceId: string) => Promise<void>
  post: (
    url: string,
    body: string,
    headers: Record<string, string>
  ) => Promise<ReviewPairHostAnswer>
  load: () => Promise<ReviewPairHostState | null>
  save: (state: ReviewPairHostState) => Promise<void>
  schedule: (run: () => void, ms: number) => () => void
  log?: (message: string) => void
}

export type ParsedHostAnswer = {
  enabled: boolean
  wantOffers: number
  revokeGeneration: number
  nextSyncMs: number
  freeDeviceIds: string[]
}

export function emptyReviewPairHostState(): ReviewPairHostState {
  return { current: null, paired: [], appliedRevokeGeneration: 0 }
}

function field(body: unknown, name: string): unknown {
  if (typeof body !== 'object' || body === null) {
    return undefined
  }
  const entry = Object.entries(body).find(([key]) => key === name)
  return entry?.[1]
}

function count(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** Reads APIMes's sync answer; null when it is not one. */
export function parseHostAnswer(body: unknown): ParsedHostAnswer | null {
  const enabled = field(body, 'enabled')
  const free = field(body, 'free_device_ids')
  if (typeof enabled !== 'boolean' || !Array.isArray(free)) {
    return null
  }
  const seconds = Number(field(body, 'next_sync_seconds'))
  const nextSyncMs =
    Number.isFinite(seconds) && seconds > 0
      ? Math.min(MAX_SYNC_MS, Math.max(MIN_SYNC_MS, Math.round(seconds * 1000)))
      : DEFAULT_SYNC_MS
  return {
    enabled,
    wantOffers: count(field(body, 'want_offers')),
    revokeGeneration: count(field(body, 'revoke_generation')),
    nextSyncMs,
    freeDeviceIds: free.filter((id): id is string => typeof id === 'string')
  }
}

/** Reads a saved state, dropping anything malformed. */
export function parseReviewPairHostState(raw: unknown): ReviewPairHostState {
  const state = emptyReviewPairHostState()
  const current = field(raw, 'current')
  const deviceId = field(current, 'deviceId')
  const pairingUrl = field(current, 'pairingUrl')
  const expiresAt = field(current, 'expiresAt')
  const handedOutAt = field(current, 'handedOutAt')
  if (
    typeof deviceId === 'string' &&
    typeof pairingUrl === 'string' &&
    typeof expiresAt === 'number'
  ) {
    state.current = {
      deviceId,
      pairingUrl,
      expiresAt,
      uploaded: field(current, 'uploaded') === true,
      handedOutAt: typeof handedOutAt === 'number' ? handedOutAt : null
    }
  }
  const paired = field(raw, 'paired')
  if (Array.isArray(paired)) {
    state.paired = paired
      .filter((id): id is string => typeof id === 'string')
      .slice(-MAX_TRACKED_PHONES)
  }
  state.appliedRevokeGeneration = count(field(raw, 'appliedRevokeGeneration'))
  return state
}

/** Starts syncing now and returns a stop function. Never throws; failures back off. */
export function startReviewPairHost(deps: ReviewPairHostDeps): () => void {
  const log = deps.log ?? (() => {})
  let state = emptyReviewPairHostState()
  let loaded = false
  let stopped = false
  let cancel: (() => void) | null = null
  let backoff = 0

  const next = (ms: number): void => {
    if (!stopped) {
      cancel = deps.schedule(() => void tick(), ms)
    }
  }

  const persist = async (): Promise<void> => {
    try {
      await deps.save(state)
    } catch {
      log('[review-pair] could not save state')
    }
  }

  // Settles the current offer against the local pairing registry; returns ids to withdraw.
  const settle = (now: number): string[] => {
    const withdraw: string[] = []
    const cur = state.current
    if (cur) {
      const status = deps.offerStatus(cur.deviceId)
      const stale =
        cur.handedOutAt === null
          ? cur.expiresAt - now < REFRESH_BEFORE_EXPIRY_MS
          : now - cur.handedOutAt >= HANDED_OUT_GRACE_MS
      if (status === 'paired') {
        state.paired = [...state.paired, cur.deviceId].slice(-MAX_TRACKED_PHONES)
        state.current = null
      } else if (status === 'gone' || stale) {
        if (cur.handedOutAt === null && cur.uploaded) {
          withdraw.push(cur.deviceId)
        }
        state.current = null
      }
    }
    state.paired = state.paired.filter((id) => deps.offerStatus(id) === 'paired')
    return withdraw
  }

  const sync = async (withdraw: string[]): Promise<ReviewPairHostAnswer> => {
    const cur = state.current
    const offers =
      cur && !cur.uploaded
        ? [
            {
              device_id: cur.deviceId,
              pairing_url: cur.pairingUrl,
              expires_at: new Date(cur.expiresAt).toISOString()
            }
          ]
        : []
    const body = JSON.stringify({
      version: deps.version,
      offers,
      paired_devices: state.paired.length,
      applied_revoke_generation: state.appliedRevokeGeneration,
      withdraw_device_ids: withdraw
    })
    return deps.post(`${deps.baseUrl()}${REVIEW_PAIR_HOST_SYNC_PATH}`, body, {
      'content-type': 'application/json',
      authorization: `Bearer ${deps.token}`
    })
  }

  // Applies one good answer; returns true when a new offer was minted and needs uploading.
  const apply = async (answer: ParsedHostAnswer, sentOffer: string | null): Promise<boolean> => {
    const cur = state.current
    if (cur) {
      if (cur.deviceId === sentOffer) {
        // Not stored while the code is disabled; upload again once it is enabled.
        cur.uploaded = answer.enabled
      } else if (
        cur.uploaded &&
        cur.handedOutAt === null &&
        answer.enabled &&
        !answer.freeDeviceIds.includes(cur.deviceId)
      ) {
        cur.handedOutAt = deps.now()
      }
    }
    if (answer.revokeGeneration > state.appliedRevokeGeneration) {
      for (const id of state.paired) {
        try {
          await deps.revoke(id)
        } catch {
          log('[review-pair] could not revoke a phone; retrying next sync')
          return false
        }
      }
      log(`[review-pair] revoked ${state.paired.length} phone(s)`)
      state.paired = []
      state.appliedRevokeGeneration = answer.revokeGeneration
    }
    if (!answer.enabled || answer.wantOffers === 0 || state.current) {
      return false
    }
    const offer = await deps.mintOffer()
    if (!offer) {
      log('[review-pair] pairing offer unavailable; retrying next sync')
      return false
    }
    state.current = { ...offer, uploaded: false, handedOutAt: null }
    return true
  }

  const tick = async (): Promise<void> => {
    cancel = null
    if (stopped) {
      return
    }
    let delay = DEFAULT_SYNC_MS
    if (!loaded) {
      state = (await deps.load().catch(() => null)) ?? state
      loaded = true
    }
    try {
      let withdraw = settle(deps.now())
      // A freshly minted offer is uploaded at once, so the code works without waiting a cycle.
      for (let round = 0; round < 2 && !stopped; round += 1) {
        const sentOffer = state.current && !state.current.uploaded ? state.current.deviceId : null
        const response = await sync(withdraw)
        withdraw = []
        if (response.status === 401) {
          log('[review-pair] APIMes refused the host token')
          await persist()
          next(UNAUTHORIZED_MS)
          return
        }
        const answer =
          response.status >= 200 && response.status < 300 ? parseHostAnswer(response.body) : null
        if (!answer) {
          throw new Error(`sync failed with HTTP ${response.status}`)
        }
        backoff = 0
        delay = answer.nextSyncMs
        const minted = await apply(answer, sentOffer)
        await persist()
        if (!minted) {
          break
        }
      }
    } catch {
      await persist()
      backoff = Math.min(MAX_BACKOFF_MS, backoff ? backoff * 2 : DEFAULT_SYNC_MS)
      delay = backoff
    }
    next(delay)
  }

  void tick()
  return () => {
    stopped = true
    cancel?.()
    cancel = null
  }
}
