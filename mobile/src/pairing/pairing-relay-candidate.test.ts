import { RelayOuterError } from '../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { racePairingCandidates, PairingCodeRejectedError } from './pairing-candidate-race'
import { afterEach, expect, it, vi } from 'vitest'
import { createRecoveringPairingRelayCandidate } from './pairing-relay-candidate'
import {
  RelayDirectorMoveNotNewerError,
  resolvePairingInviteThroughDirector
} from './mobile-relay-invite-director'
import { pairingJournal } from '../test-support/rpc-recording/fixtures/relay-pairing-fixtures'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import { createPairingStageDeadline } from './pairing-stage-deadline'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function simulate(
  mode: 'combined' | 'silent' | 'stalled' | 'slow' | 'offline' | 'expired' | 'director'
) {
  vi.useFakeTimers()
  const journal = pairingJournal(() => 'a'.repeat(43))
  if (mode === 'combined') {
    journal.metadata.relay.directorUrl = journal.metadata.relay.cellUrl
  }
  const start = Date.now()
  if (mode === 'expired') {
    journal.metadata.relay.inviteExpiresAt = start + 8100
  }
  const dials: number[] = []
  const lookups: number[] = []
  const candidate = createRecoveringPairingRelayCandidate({
    journal,
    now: Date.now,
    random: () => 0,
    connect: (_relay, _log, progress) => {
      dials.push(Date.now() - start)
      let fail: () => void = () => {}
      return {
        close: () => fail(),
        sendRequest: () =>
          new Promise<RpcResponse>((resolve, reject) => {
            fail = () => reject(new Error('closed'))
            const done = () => resolve({ ok: true, id: 'probe', result: {} })
            if (dials.length > 1 && mode !== 'offline') {
              done()
            } else if (mode === 'combined') {
              progress?.('authenticated')
            } else if (mode === 'stalled') {
              setTimeout(() => progress?.('open'), 1000)
              setTimeout(() => progress?.('hello'), 3000)
            } else if (mode === 'slow') {
              setTimeout(() => progress?.('open'), 6000)
              setTimeout(() => progress?.('hello'), 12000)
              setTimeout(() => progress?.('authenticated'), 18000)
              setTimeout(done, 24000)
            }
          })
      }
    },
    resolveDirector: async (relay, signal) => {
      const { cellUrl, assignmentEpoch } = relay
      lookups.push(Date.now() - start)
      if (mode === 'director') {
        vi.stubGlobal(
          'WebSocket',
          class {
            close() {}
          }
        )
        return resolvePairingInviteThroughDirector({ relay, signal })
      }
      throw new RelayDirectorMoveNotNewerError({
        cellUrl,
        assignmentEpoch,
        currentCellUrl: cellUrl,
        currentAssignmentEpoch: assignmentEpoch
      })
    },
    persistMove: async () => {}
  })
  const deadline = createPairingStageDeadline(25000, () => candidate.close())
  deadline.arm()
  const result = candidate
    .sendRequest('status.get')
    .then(
      (reply) => reply.ok,
      () => false
    )
    .finally(() => deadline.stop())
  return { dials, lookups, result }
}

it.each([
  ['silent', 8000, 8250],
  ['director', 8000, 13250],
  ['stalled', 11000, 13250]
] as const)(
  'recovers a %s first socket inside the initial window',
  async (mode, lookup, redial) => {
    const run = simulate(mode)
    await vi.advanceTimersByTimeAsync(redial)
    expect(run.lookups).toEqual([lookup])
    expect(run.dials).toEqual([0, redial])
    expect(await run.result).toBe(true)
  }
)
it('keeps the original socket while the handshake advances', async () => {
  const run = simulate('slow')
  await vi.advanceTimersByTimeAsync(24000)
  expect(run.dials).toEqual([0])
  expect(await run.result).toBe(true)
})
it('stops the whole race at the deadline even when every socket stalls', async () => {
  const run = simulate('offline')
  await vi.advanceTimersByTimeAsync(25000)
  expect(await run.result).toBe(false)
  expect(run.dials.length).toBeLessThanOrEqual(4)
  expect(run.dials.every((ms) => ms < 25000)).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
it('never dials after expiry during backoff', async () => {
  const run = simulate('expired')
  await vi.advanceTimersByTimeAsync(8250)
  expect(await run.result).toBe(false)
  expect(run.dials).toEqual([0])
})

it.each([4401, 4429])(
  'never spends a second invite after a terminal relay refusal %i',
  async (code) => {
    let dials = 0
    const candidate = createRecoveringPairingRelayCandidate({
      journal: pairingJournal(() => 'a'.repeat(43)),
      now: Date.now,
      connect: () => {
        dials++
        return {
          close() {},
          async sendRequest() {
            throw new RelayOuterError(code, true)
          }
        }
      },
      resolveDirector: async (relay) => relay,
      persistMove: async () => {}
    })
    const result = await racePairingCandidates([{ path: 'relay', client: candidate }]).catch(
      (error: unknown) => error
    )
    expect(result instanceof PairingCodeRejectedError).toBe(code === 4401)
    expect(dials).toBe(1)
  }
)

it('redials after a lost authenticated reply without reserving another invite for discovery', async () => {
  const run = simulate('combined')
  await vi.advanceTimersByTimeAsync(10000)
  expect(run.dials).toEqual([0])
  await vi.advanceTimersByTimeAsync(1000)
  expect(await run.result).toBe(true)
  expect(run.lookups).toEqual([])
  expect(run.dials).toHaveLength(2)
})
