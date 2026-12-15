// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import {
  useApimesUnifiedSeatSwitch,
  type ApimesUnifiedSeatSwitch
} from './use-apimes-unified-seat-switch'

type Reply = RpcResponse

function deferred() {
  let resolve!: (value: Reply) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Reply>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let root: Root | null = null

const SAVED_AT = 1_800_000_000_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(SAVED_AT)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  vi.useRealTimers()
})

function mount(reply: ReturnType<typeof deferred>) {
  const sendRequest = vi.fn(() => reply.promise)
  const client = { sendRequest }
  const onSaved = vi.fn()
  const showToast = vi.fn()
  const latest: { current: ApimesUnifiedSeatSwitch | null } = { current: null }
  let readAt = 1
  function Probe(props: { readAt: number }) {
    latest.current = useApimesUnifiedSeatSwitch({
      client,
      readAt: props.readAt,
      onSaved,
      showToast
    })
    return null
  }
  root = createRoot(document.createElement('div'))
  const render = () => act(() => root!.render(createElement(Probe, { readAt })))
  render()
  return {
    sendRequest,
    onSaved,
    showToast,
    seat: () => latest.current!,
    reread: (at: number) => {
      readAt = at
      render()
    }
  }
}

describe('useApimesUnifiedSeatSwitch', () => {
  it('shows the new state at once, then re-reads usage once APIMes saves it', async () => {
    const reply = deferred()
    const probe = mount(reply)
    act(() => probe.seat().change('ORD-1', false))

    expect(probe.sendRequest).toHaveBeenCalledWith('apimesAccount.setUnifiedSeat', {
      orderNo: 'ORD-1',
      enabled: false
    })
    expect(probe.seat().checked('ORD-1', true)).toBe(false)
    expect(probe.seat().pending('ORD-1')).toBe(true)
    expect(probe.onSaved).not.toHaveBeenCalled()

    await act(async () =>
      reply.resolve({ id: '1', ok: true, result: { ok: true, enabled: false } })
    )
    expect(probe.onSaved).toHaveBeenCalledTimes(1)
    expect(probe.seat().pending('ORD-1')).toBe(false)
    expect(probe.seat().checked('ORD-1', true)).toBe(false)
    expect(probe.showToast).not.toHaveBeenCalled()

    // The re-read carries the saved state, so the card follows APIMes again.
    probe.reread(SAVED_AT + 1)
    expect(probe.seat().checked('ORD-1', true)).toBe(true)
  })

  it('puts the switch back and says why when APIMes refuses', async () => {
    const reply = deferred()
    const probe = mount(reply)
    act(() => probe.seat().change('ORD-1', false))
    await act(async () =>
      reply.resolve({ id: '1', ok: true, result: { ok: false, error: 'sign_in_required' } })
    )
    expect(probe.seat().checked('ORD-1', true)).toBe(true)
    expect(probe.seat().pending('ORD-1')).toBe(false)
    expect(probe.onSaved).not.toHaveBeenCalled()
    expect(probe.showToast).toHaveBeenCalledWith(
      'Sign in to APIMes on your computer again to change this.'
    )
  })

  it('puts the switch back when the desktop cannot be reached or has no such method', async () => {
    const failed = deferred()
    const probe = mount(failed)
    act(() => probe.seat().change('ORD-1', true))
    expect(probe.seat().checked('ORD-1', false)).toBe(true)
    await act(async () => failed.reject(new Error('Not connected')))
    expect(probe.seat().checked('ORD-1', false)).toBe(false)
    expect(probe.showToast).toHaveBeenCalledWith('Could not save. Try again.')

    const unknown = deferred()
    probe.sendRequest.mockImplementation(() => unknown.promise)
    act(() => probe.seat().change('ORD-1', true))
    await act(async () =>
      unknown.resolve({
        id: '2',
        ok: false,
        error: { code: 'method_not_found', message: 'Unknown method' }
      })
    )
    expect(probe.seat().checked('ORD-1', false)).toBe(false)
    expect(probe.showToast).toHaveBeenCalledTimes(2)
    expect(probe.onSaved).not.toHaveBeenCalled()
  })
})
