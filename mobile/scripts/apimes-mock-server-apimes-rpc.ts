// APIMes fork layer: the paired desktop's APIMes sign-in, which the phone's Accounts screen and home
// usage cards ask for. The mock desktop is signed out; MOCK_APIMES_SEATS=1 signs it in with two
// seeded Token Plan seats whose 「通用 Key」 switches save in memory.
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApimesUsage } from '../../src/shared/apimes/apimes/apimes-agent-routing'
import {
  APIMES_ACCOUNT_SET_UNIFIED_SEAT_METHOD,
  APIMES_ACCOUNT_STATUS_METHOD,
  APIMES_ACCOUNT_USAGE_METHOD,
  ApimesSetUnifiedSeatParams,
  type ApimesHostAccountStatus
} from '../../src/shared/apimes/apimes/apimes-host-account'
import type { RpcRequest, RpcResponse } from './mock-server-rpc-handlers'

const SIGNED_OUT: ApimesHostAccountStatus = { connected: false, keyHint: null }
const SIGNED_IN: ApimesHostAccountStatus = { connected: true, keyHint: 'sk-…mock' }
const seeded = process.env.MOCK_APIMES_SEATS === '1'
// Read on every save: `fail` refuses it as APIMes would on a network error; anything else saves.
const SEAT_MODE_FILE =
  process.env.MOCK_APIMES_SEAT_MODE_FILE ?? join(tmpdir(), 'orca-mock-apimes-seat-mode')

function seatSaveFails(): boolean {
  try {
    return readFileSync(SEAT_MODE_FILE, 'utf-8').trim() === 'fail'
  } catch {
    return false
  }
}

const unified = new Map<string, boolean>([
  ['MOCK-CODEX-1', true],
  ['MOCK-CLAUDE-1', false]
])

function seededUsage(): ApimesUsage {
  const resetAt = new Date(Date.now() + 3 * 3600_000).toISOString()
  const seat = (orderNo: string, name: string, platform: 'claude' | 'codex', used: number) => ({
    id: orderNo,
    name,
    platform,
    windows: [
      { window: '5h', usedPercent: used, resetAt },
      { window: '7d', usedPercent: used / 2, resetAt }
    ],
    orderNo,
    unifiedEnabled: unified.get(orderNo) ?? null
  })
  return {
    planName: 'Token Plan',
    valid: true,
    windows: [],
    seats: [
      seat('MOCK-CODEX-1', 'Codex-Mock', 'codex', 42),
      seat('MOCK-CLAUDE-1', 'Claude-Mock', 'claude', 18)
    ],
    today: null
  }
}

export function handleApimesMockApimesRequest(
  request: RpcRequest,
  respond: (response: RpcResponse) => void,
  success: (id: string, result: unknown) => RpcResponse
): boolean {
  if (request.method === APIMES_ACCOUNT_STATUS_METHOD) {
    respond(success(request.id, seeded ? SIGNED_IN : SIGNED_OUT))
    return true
  }
  if (request.method === 'ui.getModelFavorites') {
    respond(success(request.id, { revision: 1, pins: ['own:mock-retired-model'], recent: [] }))
    return true
  }
  if (request.method === APIMES_ACCOUNT_USAGE_METHOD) {
    respond(success(request.id, seeded ? seededUsage() : null))
    return true
  }
  if (request.method === APIMES_ACCOUNT_SET_UNIFIED_SEAT_METHOD) {
    const params = ApimesSetUnifiedSeatParams.safeParse(request.params)
    if (!seeded || !params.success || !unified.has(params.data.orderNo)) {
      respond(success(request.id, { ok: false, error: 'sign_in_required' }))
      return true
    }
    if (seatSaveFails()) {
      respond(success(request.id, { ok: false, error: 'network' }))
      return true
    }
    unified.set(params.data.orderNo, params.data.enabled)
    respond(success(request.id, { ok: true, enabled: params.data.enabled }))
    return true
  }
  return false
}
