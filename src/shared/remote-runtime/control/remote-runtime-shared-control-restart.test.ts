import { expect, it } from 'vitest'
import { SharedControlRetiredRequestIds } from '../requests/remote-runtime-shared-control-retired-request-ids'
import { createSharedControlSubscription } from '../requests/remote-runtime-shared-control-subscriptions'
import { dispatchSharedControlFrame } from './remote-runtime-shared-control-frame-dispatch'
import type { SharedControlLogicalSubscription } from './remote-runtime-shared-control-types'

// A silent gap would leave the stream wrong for good. A snapshot that never fits must not loop.
it('starts a stream again once when the host dropped part of it', () => {
  const seen: unknown[] = []
  const stream: SharedControlLogicalSubscription<unknown> = createSharedControlSubscription({
    requestId: 'first',
    method: 'session.tabs.subscribe',
    params: { worktree: 'w' },
    retainedParamsBytes: 0,
    callbacks: {
      onResponse: (response) => seen.push(response),
      onError: () => {}
    }
  })
  stream.sent = true
  const subscriptions = new Map([['first', stream]])
  const retiredRequestIds = new SharedControlRetiredRequestIds()
  const sent: unknown[] = []
  const dispatch = (id: string, value: object | null) =>
    dispatchSharedControlFrame({
      frame: {
        type: 'response',
        response: value
          ? { id, ok: true, result: value, _meta: { runtimeId: 'r' } }
          : {
              id,
              ok: false,
              error: { code: 'delivery_unknown', message: '' },
              _meta: { runtimeId: 'r' }
            }
      },
      pendingRequests: new Map(),
      subscriptions,
      retiredRequestIds,
      deviceToken: 'token',
      send: (payload) => sent.push(payload) > 0
    })
  dispatch('first', { type: 'snapshot', n: 1 })
  dispatch('first', null)
  const second = stream.requestId
  expect(second).not.toBe('first')
  expect(sent.at(-1)).toMatchObject({ id: second, method: 'session.tabs.subscribe' })
  dispatch('first', { type: 'updated', n: 2 })
  expect(seen).toHaveLength(1)
  dispatch(second, { type: 'snapshot', n: 3 })
  expect(seen).toHaveLength(2)
  dispatch(second, null)
  const third = stream.requestId
  expect(third).not.toBe(second)
  dispatch(third, null)
  expect(stream.requestId).toBe(third)
  expect(seen.at(-1)).toMatchObject({ error: { code: 'delivery_unknown' } })
})
