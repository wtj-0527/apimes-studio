import { afterEach, beforeEach, expect, it } from 'vitest'
import * as z from 'zod'
import { setApimesUpstreamTestMode } from '../../../../src/shared/branding/apimes-fork-mode'
import { WorkerDockSnapshot } from '../../../../src/shared/orchestration/dock/worker-dock'
import { liveRailWorkerDetail } from '../../session/native-chat/input/live-rail/mobile-native-chat-live-rail-copy'
import { parseHostReply } from './host-reply-brand'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const CLOSED = "The worker's chat was closed in Orca"

function shownReason(resultId: string | null): string {
  const reply = {
    id: '1',
    ok: true,
    result: {
      revision: 1,
      expired: false,
      identities: [],
      anchor: null,
      rows: [
        {
          id: 'w',
          dispatchId: 'ctx_1',
          source: 's',
          name: '发布 Orca',
          title: CLOSED,
          model: null,
          state: 'failed',
          changedAt: 1,
          startedAt: 1,
          reason: CLOSED,
          settlement: null,
          resultId,
          stoppable: false,
          ownerActionsAvailable: true,
          hasModel: false
        }
      ]
    }
  }
  const parsed = z
    .object({ result: WorkerDockSnapshot })
    .parse(parseHostReply(JSON.stringify(reply)))
  const row = parsed.result.rows[0]!
  expect([row.name, row.title]).toEqual(['发布 Orca', CLOSED])
  return liveRailWorkerDetail((_key, fallback) => fallback, row)
}

it('shows an earlier computer’s saved failure in the app’s name, and an agent’s report as written', () => {
  expect(shownReason(null)).toBe("The worker's chat was closed in APIMes")
  expect(shownReason('msg_1')).toBe(CLOSED)
})
