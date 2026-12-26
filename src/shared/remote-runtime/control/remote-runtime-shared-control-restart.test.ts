import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SharedControlRetiredRequestIds } from '../requests/remote-runtime-shared-control-retired-request-ids'
import {
  closeSharedControlLogicalSubscription,
  createSharedControlSubscription
} from '../requests/remote-runtime-shared-control-subscriptions'
import { SharedControlBinaryChannels } from './remote-runtime-shared-control-binary-channels'
import { dispatchSharedControlFrame } from './remote-runtime-shared-control-frame-dispatch'
import type { SharedControlLogicalSubscription } from './remote-runtime-shared-control-types'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function openStream(channel?: { restartsInPlace: boolean }) {
  const seen: unknown[] = []
  const stream: SharedControlLogicalSubscription<unknown> = createSharedControlSubscription({
    requestId: 'first',
    method: 'session.tabs.subscribe',
    params: { worktree: 'w' },
    retainedParamsBytes: 0,
    callbacks: {
      onResponse: (response) => seen.push(response),
      onError: () => seen.push('error'),
      onClose: () => seen.push('close')
    }
  })
  const subscriptions = new Map([['first', stream]])
  const channelFrames: Uint8Array[] = []
  const binaryChannels = channel
    ? new SharedControlBinaryChannels({
        subscriptions,
        send: (frame) => channelFrames.push(frame) > 0
      })
    : null
  binaryChannels?.assign(stream, channel!)
  stream.sent = true
  const retiredRequestIds = new SharedControlRetiredRequestIds()
  const sent: { method?: string }[] = []
  const link = { up: true }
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
      binaryChannels,
      send: (payload) => link.up && sent.push(Object.assign({}, payload)) > 0
    })
  const starts = () => sent.filter(({ method }) => method === stream.method)
  return { stream, subscriptions, seen, starts, link, dispatch, channelFrames }
}

// A silent gap would leave the stream wrong for good.
it('starts a stream again when the host dropped part of it', () => {
  const { stream, seen, starts, dispatch } = openStream()
  dispatch('first', { type: 'snapshot', n: 1 })
  dispatch('first', null)
  const second = stream.requestId
  expect(second).not.toBe('first')
  expect(starts().at(-1)).toMatchObject({ id: second, method: 'session.tabs.subscribe' })
  dispatch('first', { type: 'updated', n: 2 })
  expect(seen).toHaveLength(1)
  dispatch(second, { type: 'snapshot', n: 3 })
  expect(seen).toHaveLength(2)
})

it('keeps starting again, ever more slowly, while the queue stays full', async () => {
  const { stream, seen, starts, link, dispatch } = openStream()
  dispatch('first', null)
  expect(starts()).toHaveLength(1)
  for (let second = 0; second < 60; second++) {
    if (stream.sent) {
      dispatch(stream.requestId, null)
    }
    await vi.advanceTimersByTimeAsync(1000)
  }
  // At 0, 1, 3, 7, 15 and 30 seconds, then every 30.
  expect(starts().length).toBeGreaterThanOrEqual(6)
  expect(starts().length).toBeLessThanOrEqual(8)
  expect(seen).toEqual([])

  // A send that fails while the route changes must not end the stream either.
  dispatch(stream.requestId, null)
  link.up = false
  await vi.advanceTimersByTimeAsync(60_000)
  link.up = true
  await vi.advanceTimersByTimeAsync(31_000)
  dispatch(stream.requestId, { type: 'snapshot', n: 9 })
  expect(seen).toMatchObject([{ ok: true, result: { n: 9 } }])
})

it('sends nothing more for a stream closed while it waits', async () => {
  const { stream, subscriptions, starts, dispatch } = openStream()
  dispatch('first', null)
  dispatch(stream.requestId, null)
  closeSharedControlLogicalSubscription({ subscriptions, subscription: stream, request: () => {} })
  expect(subscriptions.size).toBe(0)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(starts()).toHaveLength(1)
})

it('restarts a text stream on a channel in place, and hands any other back to its owner', () => {
  const text = openStream({ restartsInPlace: true })
  text.dispatch('first', null)
  expect(text.channelFrames).toHaveLength(1)
  expect(text.starts()).toMatchObject([{ id: text.stream.requestId, binaryChannel: 2 }])
  expect(text.seen).toEqual([])

  const terminal = openStream({ restartsInPlace: false })
  terminal.dispatch('first', null)
  // The host still runs the stream it could not deliver, so its channel is closed there.
  expect(terminal.channelFrames).toHaveLength(1)
  expect(terminal.starts()).toEqual([])
  expect(terminal.seen).toMatchObject([{ error: { code: 'delivery_unknown' } }, 'close'])
})
