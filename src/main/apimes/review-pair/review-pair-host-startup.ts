// APIMes fork layer: wires the review pairing host (review-pair-host.ts) to Electron and the
// runtime's pairing registry. Off unless this machine has the code's host token: env
// APIMES_STUDIO_REVIEW_PAIR_TOKEN, or the file `review-pair-token` in the app's data folder.
import { app, net } from 'electron'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { apimesBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { requestMobilePairingOffer } from '../../runtime/rpc/server/pairing/pairing-offer-requests'
import { MOBILE_PAIRING_OFFER_TTL_MS } from '../../runtime/rpc/server/pairing/pairing-offer-expiry'
import { isExpiredPairingOffer } from '../../runtime/rpc/server/pairing/device-entry'
import {
  parseReviewPairHostState,
  reviewPairHostToken,
  startReviewPairHost,
  type ReviewOffer,
  type ReviewOfferStatus
} from './review-pair-host'

const REQUEST_TIMEOUT_MS = 15_000
const TOKEN_FILE = 'review-pair-token'
const STATE_FILE = 'review-pair-host.json'

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** Where the offer row stands: still unused, now a paired phone, or gone. */
function offerStatus(runtimeRpc: OrcaRuntimeRpcServer, deviceId: string): ReviewOfferStatus {
  const devices = runtimeRpc.getDeviceRegistry()?.listDevices() ?? []
  // A phone that paired with the offer's token may live on as a key fork of it.
  if (devices.some((d) => d.scope === 'mobile' && d.forkedFrom === deviceId)) {
    return 'paired'
  }
  const row = devices.find((d) => d.deviceId === deviceId)
  if (!row || row.scope !== 'mobile' || isExpiredPairingOffer(row, Date.now())) {
    return 'gone'
  }
  return row.lastSeenAt > 0 ? 'paired' : 'pending'
}

async function revokePhone(runtimeRpc: OrcaRuntimeRpcServer, deviceId: string): Promise<void> {
  const devices = runtimeRpc.getDeviceRegistry()?.listDevices() ?? []
  const ids = devices
    .filter((d) => d.scope === 'mobile' && (d.deviceId === deviceId || d.forkedFrom === deviceId))
    .map((d) => d.deviceId)
  for (const id of ids) {
    // Revoking the offer row cascades to its forks, which may already be gone then.
    if (
      runtimeRpc.getDeviceRegistry()?.getDevice(id) &&
      !(await runtimeRpc.revokeMobileDevice(id))
    ) {
      throw new Error('revoke failed')
    }
  }
}

async function mintOffer(runtimeRpc: OrcaRuntimeRpcServer): Promise<ReviewOffer | null> {
  // Rotation drops the host's earlier unused offers, so an abandoned one cannot come back.
  const offer = await requestMobilePairingOffer(runtimeRpc, {
    connectionMode: 'automatic',
    rotate: true,
    offerTtlMs: MOBILE_PAIRING_OFFER_TTL_MS
  })
  if (!offer.available || offer.connectionMode !== 'automatic') {
    return null
  }
  return {
    deviceId: offer.deviceId,
    pairingUrl: offer.pairingUrl,
    expiresAt: offer.offerExpiresAt ?? Date.now() + MOBILE_PAIRING_OFFER_TTL_MS
  }
}

async function post(url: string, body: string, headers: Record<string, string>) {
  const response = await net.fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  const text = await response.text()
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  return { status: response.status, body: parsed }
}

/** Starts the review pairing host when this machine has a host token. */
export async function startApimesReviewPairHost(runtimeRpc: OrcaRuntimeRpcServer): Promise<void> {
  const dataDir = getCanonicalUserDataPath()
  const tokenFile = await readOptional(join(dataDir, TOKEN_FILE))
  const token = reviewPairHostToken(process.env, () => tokenFile)
  if (!token) {
    return
  }
  const statePath = join(dataDir, STATE_FILE)
  const stop = startReviewPairHost({
    token,
    version: app.getVersion(),
    baseUrl: () => apimesBaseUrl(),
    now: () => Date.now(),
    mintOffer: () => mintOffer(runtimeRpc),
    offerStatus: (deviceId) => offerStatus(runtimeRpc, deviceId),
    revoke: (deviceId) => revokePhone(runtimeRpc, deviceId),
    post,
    load: async () => {
      const raw = await readOptional(statePath)
      if (raw === null) {
        return null
      }
      try {
        return parseReviewPairHostState(JSON.parse(raw))
      } catch {
        return null
      }
    },
    save: async (state) => {
      const tmp = `${statePath}.tmp`
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600 })
      await rename(tmp, statePath)
    },
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms)
      timer.unref?.()
      return () => clearTimeout(timer)
    },
    log: (message) => console.warn(message)
  })
  console.warn('[review-pair] review pairing host started')
  app.once('will-quit', stop)
}
