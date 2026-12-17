// @vitest-environment happy-dom
import { botRefKey } from './bot-hosts'
import { pendingGitHubAdd, reopenGitHubAdd } from './connector-connect-store'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CONNECTOR_SIGN_IN_ON_PHONE_RUNTIME_CAPABILITY } from '../../../shared/bot-runtime-capabilities'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import {
  cancelConnectorConnect,
  redeemConnectorLink,
  startConnectorConnect,
  useConnectorConnect
} from './connector-connect-state'

const { rpc, readStatus, openHostPage, openPairedPage } = vi.hoisted(() => ({
  rpc: vi.fn(),
  readStatus: vi.fn(),
  openHostPage: vi.fn(() => 'orca-browser'),
  openPairedPage: vi.fn((_host, _url, options) => {
    options.onBrowserOpenComplete({ pageId: 'page' })
    return 'orca-browser'
  })
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))
vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-probe', () => ({
  getRuntimeEnvironmentStatus: readStatus
}))
vi.mock('./bot-host-page', () => ({
  botHostHasPageBot: () => true,
  openBotHostPage: openHostPage,
  openBotHostPageOrSay: openPairedPage
}))

const bot = { id: 'bot', hostId: 'runtime:server' } as const
const target = { kind: 'environment', environmentId: 'server' }
const pairing = { id: 'server', createdAt: 1, pairingRevision: 4 }
const url = 'https://example.test/authorize'
const link = { source: 'github' }
const openUrl = vi.fn<() => Promise<void>>()

function capabilities(names: string[]): void {
  readStatus.mockResolvedValue({
    ...createCompatibleRuntimeStatusResponse('server').result,
    capabilities: names
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  localStorage.clear()
  sessionStorage.clear()
  replaceRuntimeEnvironmentRevisions([pairing])
  vi.stubGlobal('api', { shell: { openUrl } })
  openUrl.mockResolvedValue(undefined)
  capabilities([CONNECTOR_SIGN_IN_ON_PHONE_RUNTIME_CAPABILITY])
  rpc.mockImplementation(async (_target, method) => {
    switch (method) {
      case 'bots.connect.start':
        return { ok: true, value: { tripId: 'trip', authorizeUrl: url } }
      case 'bots.connect.wait':
        return { state: 'done', result: { ok: true, value: null } }
      case 'bots.connect.redeem':
        return { ok: true, value: link }
      default:
        return { ok: false, error: 'fixture' }
    }
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('returns a paired trip from the regular browser to the host that started it', async () => {
  await startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })

  expect(rpc).toHaveBeenCalledWith(
    target,
    'bots.connect.start',
    {
      source: 'github',
      switchAccount: false,
      returnTo: 'client'
    },
    { timeoutMs: undefined, expectedEnvironmentPairingRevision: 4 }
  )
  expect(openUrl).toHaveBeenCalledWith(url)
  expect(openPairedPage).not.toHaveBeenCalled()
  expect(openHostPage).not.toHaveBeenCalled()

  expect(await redeemConnectorLink('github', 'result')).toEqual({ ok: true, value: link })
  expect(rpc).toHaveBeenCalledWith(
    target,
    'bots.connect.redeem',
    {
      source: 'github',
      result: 'result'
    },
    { timeoutMs: undefined, expectedEnvironmentPairingRevision: 4 }
  )
})

it.each(['current', 're-paired', 'expired', 'removed'] as const)(
  'recovers only a current paired return after reloading (%s)',
  async (status) => {
    await startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })
    if (status === 'expired') {
      vi.setSystemTime(Date.now() + 10 * 60_000)
    }
    vi.resetModules()
    const fresh = await import('./connector-connect-state')
    if (status === 're-paired') {
      const registry =
        await import('@/runtime/rpc/environment-revisions/runtime-environment-revision')
      registry.replaceRuntimeEnvironmentRevisions([{ ...pairing, pairingRevision: 5 }])
    }
    if (status === 'removed') {
      const catalog =
        await import('@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh')
      catalog.setRuntimeEnvironmentCatalogRefresher(async () => new Map())
    }
    rpc.mockClear()

    const result = await fresh.redeemConnectorLink('github', 'result')

    if (status === 'current') {
      expect(result).toEqual({ ok: true, value: link })
      expect(rpc).toHaveBeenCalledWith(
        target,
        'bots.connect.redeem',
        {
          source: 'github',
          result: 'result'
        },
        { timeoutMs: undefined, expectedEnvironmentPairingRevision: 4 }
      )
    } else {
      expect(result).toEqual({ ok: false, error: 'expired' })
      expect(await fresh.redeemConnectorLink('github', 'result')).toEqual({
        ok: false,
        error: 'expired'
      })
      expect(rpc).not.toHaveBeenCalled()
    }
    expect(localStorage.length).toBe(0)
  }
)

it('declines a late paired return after the expiry timer clears its saved route', async () => {
  await startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(localStorage.length).toBe(0)
  rpc.mockClear()

  expect(await redeemConnectorLink('github', 'result')).toEqual({ ok: false, error: 'expired' })
  expect(rpc).not.toHaveBeenCalled()
})

it('ends the active wait when its paired return is rejected after a pairing change', async () => {
  const { result } = renderHook(() => useConnectorConnect(bot.hostId, 'github'))
  await act(() => startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' }))
  expect(result.current).toEqual({ status: 'waiting' })
  replaceRuntimeEnvironmentRevisions([{ ...pairing, pairingRevision: 5 }])
  rpc.mockClear()

  await act(async () => {
    expect(await redeemConnectorLink('github', 'result')).toEqual({ ok: false, error: 'expired' })
  })

  expect(result.current).toEqual({ status: 'failed', error: 'expired' })
  expect(rpc).not.toHaveBeenCalled()
})

it('keeps a canceled paired return away from the local fallback across renderer reload', async () => {
  await startConnectorConnect('local', 'github')
  await startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })
  cancelConnectorConnect(bot.hostId, 'github')
  expect(localStorage.length).toBe(0)
  vi.resetModules()
  const fresh = await import('./connector-connect-state')
  rpc.mockClear()

  expect(await fresh.redeemConnectorLink('github', 'result')).toEqual({
    ok: false,
    error: 'expired'
  })
  expect(rpc).not.toHaveBeenCalled()

  await fresh.startConnectorConnect('local', 'github')
  expect(await fresh.redeemConnectorLink('github', 'new-result')).toEqual({ ok: true, value: link })
})

it('keeps a successful redemption in control when another callback arrives after expiry', async () => {
  const { result } = renderHook(() => useConnectorConnect(bot.hostId, 'github'))
  await act(() => startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' }))
  const called = Promise.withResolvers<void>()
  const response = Promise.withResolvers<{ ok: true; value: typeof link }>()
  rpc.mockImplementationOnce(() => {
    called.resolve()
    return response.promise
  })

  await act(async () => {
    const first = redeemConnectorLink('github', 'result')
    await called.promise
    vi.setSystemTime(Date.now() + 10 * 60_000)
    const late = redeemConnectorLink('github', 'result')
    await Promise.resolve()
    response.resolve({ ok: true, value: link })
    await Promise.all([first, late])
  })

  expect(result.current).toEqual({ status: 'linked', link })
  expect(rpc.mock.calls.filter(([, method]) => method === 'bots.connect.redeem')).toHaveLength(1)
})

it.each(['local', bot.hostId] as const)(
  'redeems a valid callback behind two stale tokens (%s)',
  async (hostId) => {
    await startConnectorConnect(
      hostId,
      'github',
      hostId === 'local' ? {} : { bot, destination: 'regular' }
    )
    const called = Promise.withResolvers<void>()
    const response = Promise.withResolvers<{ ok: false; error: string }>()
    rpc
      .mockImplementationOnce(() => {
        called.resolve()
        return response.promise
      })
      .mockResolvedValueOnce({ ok: false, error: 'expired' })

    const stale = redeemConnectorLink('github', 'stale')
    await called.promise
    const second = redeemConnectorLink('github', 'also-stale')
    const valid = redeemConnectorLink('github', 'valid')
    await Promise.resolve()
    response.resolve({ ok: false, error: 'expired' })

    expect(await stale).toEqual({ ok: false, error: 'expired' })
    expect(await second).toEqual({ ok: false, error: 'expired' })
    expect(await valid).toEqual({ ok: true, value: link })
    expect(
      rpc.mock.calls
        .filter(([, method]) => method === 'bots.connect.redeem')
        .map(([, , params]) => params.result)
    ).toEqual(['stale', 'also-stale', 'valid'])
  }
)

it('rejects a regular-browser trip before an older paired host starts its loopback', async () => {
  capabilities([])
  const { result } = renderHook(() => useConnectorConnect(bot.hostId, 'github'))

  await act(() => startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' }))

  expect(result.current).toEqual({ status: 'failed', error: 'update_host' })
  expect(rpc).not.toHaveBeenCalled()
  expect(openUrl).not.toHaveBeenCalled()
})

it.each(['paired', undefined] as const)(
  'keeps the paired loopback with browser choice %s',
  async (destination) => {
    await startConnectorConnect(bot.hostId, 'github', { bot, destination })

    expect(rpc).toHaveBeenCalledWith(
      target,
      'bots.connect.start',
      {
        source: 'github',
        switchAccount: false
      },
      expect.anything()
    )
    expect(openUrl).not.toHaveBeenCalled()
  }
)

it('cancels the host trip if the chosen regular browser fails to open', async () => {
  openUrl.mockRejectedValueOnce(new Error('Browser did not open'))
  await startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })

  expect(rpc).toHaveBeenCalledWith(
    target,
    'bots.connect.cancel',
    { source: 'github' },
    { expectedEnvironmentPairingRevision: 4 }
  )
  expect(localStorage.length).toBe(0)
  expect(rpc.mock.calls.some(([, method]) => method === 'bots.connect.wait')).toBe(false)
})

it('releases a canceled trip before the regular browser opener returns', async () => {
  const opening = Promise.withResolvers<void>()
  const opened = Promise.withResolvers<void>()
  openUrl.mockImplementationOnce(() => {
    opened.resolve()
    return opening.promise
  })
  const start = startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })

  await opened.promise
  cancelConnectorConnect(bot.hostId, 'github')
  await start
  opening.resolve()

  expect(rpc).toHaveBeenCalledWith(
    target,
    'bots.connect.cancel',
    { source: 'github' },
    { expectedEnvironmentPairingRevision: 4 }
  )
  expect(localStorage.length).toBe(0)
  expect(rpc.mock.calls.some(([, method]) => method === 'bots.connect.wait')).toBe(false)
})

it('a cancelled start cannot reopen its browser after a retry', async () => {
  const first = Promise.withResolvers<{
    ok: true
    value: { tripId: string; authorizeUrl: string }
  }>()
  rpc.mockReturnValueOnce(first.promise)
  const opened: string[] = []
  const stale = startConnectorConnect('local', 'github', { onOpened: () => opened.push('stale') })
  cancelConnectorConnect('local', 'github')
  await startConnectorConnect('local', 'github', { onOpened: () => opened.push('retry') })
  first.resolve({ ok: true, value: { tripId: 'old', authorizeUrl: url } })
  await stale
  expect(opened).toEqual(['retry'])
  cancelConnectorConnect('local', 'github')
})

it('a late GitHub deep link cannot displace an active loopback or reopen a cancelled trip', async () => {
  const { result } = renderHook(() => useConnectorConnect('local', 'github'))
  const waiting = Promise.withResolvers<void>()
  const callback = Promise.withResolvers<unknown>()
  rpc
    .mockImplementationOnce(async () => ({
      ok: true,
      value: { tripId: 'loopback', authorizeUrl: url }
    }))
    .mockImplementationOnce(() => {
      waiting.resolve()
      return callback.promise
    })
    .mockResolvedValueOnce({ ok: false, error: 'expired' })
  await act(async () => {
    const trip = startConnectorConnect('local', 'github')
    await waiting.promise
    await redeemConnectorLink('github', 'stale')
    callback.resolve({ state: 'done', result: { ok: true, value: link } })
    await trip
  })
  expect(result.current).toEqual({ status: 'linked', link })
  await act(async () => {
    await startConnectorConnect('local', 'github')
    cancelConnectorConnect('local', 'github')
    expect(await redeemConnectorLink('github', 'late')).toEqual({ ok: false, error: 'expired' })
  })
  expect(result.current).toEqual({ status: 'idle' })
})

it('only the latest GitHub add can resume, once, across cancel, retry and late browser returns', async () => {
  const resumed: string[] = []
  const add = (owner: string) =>
    startConnectorConnect('local', 'github', { owner, onLinked: () => resumed.push(owner) })
  await add('first')
  const pending = Promise.withResolvers<{ ok: true; value: typeof link }>()
  rpc.mockImplementationOnce(() => pending.promise)
  const late = redeemConnectorLink('github', 'old')
  cancelConnectorConnect('local', 'github')
  await add('second')
  pending.resolve({ ok: true, value: link })
  await late
  expect(resumed).toEqual([])
  await redeemConnectorLink('github', 'new')
  await redeemConnectorLink('github', 'new')
  expect(resumed).toEqual(['second'])
})

it('keeps a dismissed GitHub add scoped to its bot across browser switches and cancellation', async () => {
  const other = { ...bot, id: 'other' }
  const local = { ...bot, hostId: 'local' } as const
  const resumed: string[] = []
  await startConnectorConnect(bot.hostId, 'github', {
    bot,
    owner: botRefKey(bot),
    onLinked: () => resumed.push('linked')
  })
  const original = pendingGitHubAdd(bot)!
  expect(original).toEqual({ status: 'waiting' })
  expect(pendingGitHubAdd(other)).toBeNull()
  expect(pendingGitHubAdd(local)).toBeNull()
  reopenGitHubAdd(bot, 'regular')
  await vi.advanceTimersByTimeAsync(0)
  cancelConnectorConnect(bot.hostId, 'github', original)
  expect(pendingGitHubAdd(bot)).toEqual({ status: 'waiting' })
  expect(await redeemConnectorLink('github', 'valid')).toEqual({ ok: true, value: link })
  expect(resumed).toEqual(['linked'])
  expect(pendingGitHubAdd(bot)).toBeNull()
  await startConnectorConnect('local', 'github', { bot: local, owner: botRefKey(local) })
  cancelConnectorConnect('local', 'github', pendingGitHubAdd(local)!)
  reopenGitHubAdd(local, 'regular')
  expect(pendingGitHubAdd(local)).toBeNull()
  expect(await redeemConnectorLink('github', 'late')).toEqual({ ok: false, error: 'expired' })
})
