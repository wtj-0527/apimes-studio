// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  OauthLoopbackOpenArgs,
  OauthLoopbackWaitResult
} from '../../../shared/oauth-loopback-ipc'
import { CONNECTOR_SIGN_IN_ON_PHONE_RUNTIME_CAPABILITY } from '../../../shared/bot-runtime-capabilities'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import {
  cancelConnectorConnect,
  redeemConnectorLink,
  redeemTeamsLink,
  startConnectorConnect,
  startTeamsSetup,
  useConnectorConnect
} from './connector-connect-state'
import { botRefKey } from './bot-hosts'
import { pendingGitHubAdd, reopenGitHubAdd } from './connector-connect-store'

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
  useBotHostPagesOpen: () => true,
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

function stubLoopback() {
  const waited = Promise.withResolvers<OauthLoopbackWaitResult>()
  const oauthLoopback = {
    open: vi.fn<
      (args: OauthLoopbackOpenArgs) => Promise<{ listenerId: string; port: number } | null>
    >(async () => ({ listenerId: 'L-1', port: 45_123 })),
    arm: vi.fn(async () => true),
    wait: vi.fn(() => waited.promise),
    finish: vi.fn(async () => {}),
    cancel: vi.fn(async () => {})
  }
  vi.stubGlobal('api', { shell: { openUrl }, oauthLoopback })
  return { oauthLoopback, waited }
}

it('rejects a local loopback return after the paired host re-pairs and cancels listeners on cancel', async () => {
  const { oauthLoopback, waited } = stubLoopback()
  const tripId = '22222222-2222-4222-8222-222222222222'
  const code = 'd'.repeat(43)
  rpc.mockImplementation(async (_target, method) => {
    switch (method) {
      case 'bots.connect.start':
        return { ok: true, value: { tripId, authorizeUrl: url, clientLoopback: true } }
      case 'bots.connect.wait':
        return { state: 'done', result: { ok: true, value: null } }
      default:
        return { ok: true, value: link }
    }
  })

  const { result } = renderHook(() => useConnectorConnect(bot.hostId, 'linear'))
  await act(() => startConnectorConnect(bot.hostId, 'linear', { bot, destination: 'regular' }))
  replaceRuntimeEnvironmentRevisions([{ ...pairing, pairingRevision: 5 }])
  rpc.mockClear()

  await act(async () => {
    waited.resolve({
      status: 'received',
      callbackUrl: `http://127.0.0.1:45123/connector/done?r=${code}&n=${'n'.repeat(43)}`,
      query: `r=${code}&n=${'n'.repeat(43)}`
    })
    await Promise.resolve()
  })

  await vi.waitFor(() => {
    expect(result.current).toEqual({ status: 'failed', error: 'expired' })
  })
  expect(rpc).not.toHaveBeenCalled()
  expect(oauthLoopback.finish).toHaveBeenCalledWith({
    listenerId: 'L-1',
    outcome: { ok: false }
  })

  // Explicit cancel closes the active desktop listener.
  replaceRuntimeEnvironmentRevisions([pairing])
  const second = stubLoopback()
  await act(() => startConnectorConnect(bot.hostId, 'linear', { bot, destination: 'regular' }))
  act(() => cancelConnectorConnect(bot.hostId, 'linear'))
  expect(second.oauthLoopback.cancel).toHaveBeenCalledWith({ listenerId: 'L-1' })
})

it('does not forward a loopback callback to another window’s newer paired host', async () => {
  const { oauthLoopback, waited } = stubLoopback()
  const code = 'e'.repeat(43)
  rpc.mockImplementation(async (_target, method) => {
    switch (method) {
      case 'bots.connect.start':
        return { ok: true, value: { tripId: 'trip-1', authorizeUrl: url, clientLoopback: true } }
      case 'bots.connect.wait':
        return { state: 'done', result: { ok: true, value: null } }
      default:
        return { ok: true, value: link }
    }
  })

  const { result } = renderHook(() => useConnectorConnect(bot.hostId, 'linear'))
  await act(() => startConnectorConnect(bot.hostId, 'linear', { bot, destination: 'regular' }))

  // Another window starts Linear on a different paired host and replaces the shared return record.
  const otherWindowRecord = JSON.stringify({
    hostId: 'runtime:other-server',
    pairingRevision: 9,
    expiresAt: Date.now() + 10 * 60_000
  })
  localStorage.setItem('orca.bots.connectorReturn.v1.linear', otherWindowRecord)
  rpc.mockClear()

  await act(async () => {
    waited.resolve({
      status: 'received',
      callbackUrl: `http://127.0.0.1:45123/connector/done?r=${code}&n=${'n'.repeat(43)}`,
      query: `r=${code}&n=${'n'.repeat(43)}`
    })
    await Promise.resolve()
  })

  await vi.waitFor(() => {
    expect(result.current).toEqual({ status: 'failed', error: 'expired' })
  })
  expect(rpc).not.toHaveBeenCalled()
  expect(localStorage.getItem('orca.bots.connectorReturn.v1.linear')).toBe(otherWindowRecord)
  expect(oauthLoopback.finish).toHaveBeenCalledWith({
    listenerId: 'L-1',
    outcome: { ok: false }
  })
})

it('opens only Microsoft’s own page for Teams, and no foreign link ends the sign-in', async () => {
  const setup = { companyId: 'acme', state: 'review', since: 1 }
  const teamsLink = { source: 'teams', teamsSetup: { botId: 'bot', company: setup } }
  let page = 'https://login.microsoftonline.com.evil.example/authorize'
  let answer: object = { ok: false, error: 'expired' }
  rpc.mockImplementation(async (_target, method) => {
    switch (method) {
      case 'bots.teams.setUp':
        return { ok: true, value: { tripId: 'trip', authorizeUrl: page, expiresAt: 1 } }
      case 'bots.connect.wait':
        return { state: 'done', result: { ok: true, value: null } }
      case 'bots.connect.redeem':
        return answer
      default:
        return { ok: false, error: 'teams_off' }
    }
  })
  const { result } = renderHook(() => useConnectorConnect('local', 'teams'))
  // Before any sign-in, a link prepared for somebody else leaves no error behind.
  const foreign = 'f'.repeat(43)
  expect(await redeemTeamsLink(foreign)).toBeNull()
  expect(result.current).toEqual({ status: 'idle' })

  const local = {
    bot: { id: 'bot', hostId: 'local' },
    destination: 'regular',
    owner: 'setup'
  } as const
  await act(() => startTeamsSetup('local', 'bot', local))
  expect(openUrl).not.toHaveBeenCalled()
  expect(result.current.status).toBe('failed')

  page = 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize'
  await act(() => startTeamsSetup('local', 'bot', local))
  expect(openUrl).toHaveBeenCalledOnce()
  for (const error of ['expired', 'wrong_account', 'cloud_error']) {
    answer = { ok: false, error }
    await act(() => redeemTeamsLink(foreign))
    expect(result.current).toEqual({ status: 'waiting' })
  }
  rpc.mockClear()
  await act(() => redeemTeamsLink('malformed'))
  expect(rpc).not.toHaveBeenCalled()

  answer = { ok: true, value: teamsLink }
  await act(() => redeemTeamsLink('o'.repeat(43)))
  expect(result.current).toEqual({ status: 'linked', link: teamsLink })

  // "It's me" says it is connected only after a sign-in of its own, and closing it ends no other.
  const itsMe = renderHook(() => useConnectorConnect('local', 'teams', 'its-me'))
  expect(itsMe.result.current).toEqual({ status: 'idle' })
  act(() => cancelConnectorConnect('local', 'teams', 'its-me'))
  expect(result.current.status).toBe('linked')
})

it('leaves another window’s paired sign-in alone when an idle window closes', async () => {
  await startConnectorConnect(bot.hostId, 'github', { bot, destination: 'regular' })
  const stored = JSON.stringify(localStorage)
  vi.resetModules()
  const idleWindow = await import('./connector-connect-state')
  rpc.mockClear()

  idleWindow.cancelConnectorConnect(bot.hostId, 'github')

  expect(JSON.stringify(localStorage)).toBe(stored)
  expect(rpc).not.toHaveBeenCalled()
})

it('ends a sign-in cancelled before the computer had begun it, and opens no page for it', async () => {
  const started = Promise.withResolvers<object>()
  const ended: unknown[] = []
  const asked: string[] = []
  rpc.mockImplementation(async (_target, method, params) => {
    asked.push(method)
    if (method === 'bots.connect.cancel') {
      ended.push(params.tripId)
    }
    return method === 'bots.connect.start' ? started.promise : {}
  })
  const start = startConnectorConnect('local', 'slack', {
    destination: 'regular',
    owner: 'a',
    slackLink: { slackPerson: { teamId: 'T1' }, expectedAccountId: 'maya' }
  })
  cancelConnectorConnect('local', 'slack', 'a')
  // Nothing to end there yet.
  expect(asked).toEqual(['bots.connect.start', 'bots.connect.cancel'])
  started.resolve({ ok: true, value: { tripId: 'late', authorizeUrl: url } })
  await start
  expect(asked).toEqual(['bots.connect.start', 'bots.connect.cancel', 'bots.connect.cancel'])
  // By its own id, so another window's newer sign-in goes on.
  expect(ended).toEqual([undefined, 'late'])
  expect(openUrl).not.toHaveBeenCalled()
})
