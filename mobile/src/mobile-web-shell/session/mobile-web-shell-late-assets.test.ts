import { describe, expect, it, vi } from 'vitest'
import { MOBILE_WEB_BUNDLE_CAPABILITY } from '../../../../src/shared/mobile-web-bundle/mobile-web-bundle-capability'
import { bundleHost } from '../../transport/web-bundle/mobile-web-bundle-host.test-fixture'
import { markRpcDeliveryUnknown } from '../../transport/rpc/rpc-delivery-ambiguity'
import {
  createFakeGenerationFileSystem,
  type FakeGenerationFileSystem
} from '../generations/generation-file-system-fake'
import { createGenerationStore } from '../generations/generation-store'
import { deriveHostCacheKey } from '../generations/host-cache-key'
import {
  createMobileWebShellSession,
  reduceMobileWebShellSession
} from './mobile-web-shell-session'
import type {
  MobileWebShellGates,
  MobileWebShellSessionEvent
} from './mobile-web-shell-session-contract'
import { runShellEffect, type ShellEffectContext } from './mobile-web-shell-session-effects'
import type { MobileWebShellRuntime } from './mobile-web-shell-runtime'
import { createShellPageDeadline } from './shell-page-deadline'

// Guards PR 454's first version: the first page to open never fetched its icon font and bot pictures.
// Events here come only from the effects the session asked for, plus what a WebView, connection or user does.

vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => {} }) } }))
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, Paths: {} }))
vi.mock('./mobile-web-shell-runtime', () => ({
  DOCUMENT_LOAD_DEADLINE_MS: 20_000,
  PAGE_READY_DEADLINE_MS: 20_000
}))
vi.mock('expo-crypto', async () => {
  const { sha256: hash } = await import('@noble/hashes/sha256')
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_algorithm: string, data: Uint8Array) => hash(data).buffer
  }
})

const HOST_KEY = deriveHostCacheKey('host-1')
const LATE = ['font.txt', 'mark.txt']
const FILES = { 'a.txt': 'aa', 'font.txt': 'font', 'mark.txt': 'mark' }
const OPEN: MobileWebShellGates = {
  statusPending: false,
  statusReadable: true,
  reachability: 'connected',
  hostCapabilities: [MOBILE_WEB_BUNDLE_CAPABILITY],
  hostStatus: { protocolVersion: 1, minCompatibleMobileVersion: 1 }
}
const CLOSED: MobileWebShellGates = { ...OPEN, reachability: 'unreachable', retrying: true }

function desktop(files: Record<string, string>) {
  const link = { cutLate: false, cutAll: false }
  const host = bundleHost(files, {
    packBytes: 4,
    late: LATE,
    intercept: ({ params }) => {
      if (link.cutAll || (link.cutLate && /font|mark/.test(JSON.stringify(params)))) {
        throw markRpcDeliveryUnknown(new Error('link cut'))
      }
      return undefined
    }
  })
  return { ...host, link }
}
type Desktop = ReturnType<typeof desktop>

function openShell(fileSystem: FakeGenerationFileSystem, first: Desktop, on = OPEN) {
  const store = createGenerationStore({ fileSystem })
  const shell = { host: first, session: createMobileWebShellSession('/h/host-1') }
  const timers = new Set<{ run: () => void; delayMs: number }>()
  const setForegroundTimer = (run: () => void, delayMs: number) => {
    const timer = { run, delayMs }
    timers.add(timer)
    return () => void timers.delete(timer)
  }
  let sessions = 0
  const runtime: MobileWebShellRuntime = {
    createStore: () => store,
    mintSessionId: () => `session-${String((sessions += 1))}`,
    claimSpareSessionId: async () => null,
    now: () => 0,
    setForegroundTimer
  }
  const downloads = new Set<AbortController>()
  const manifest: ShellEffectContext['manifest'] = { current: null }
  const deadline = createShellPageDeadline(setForegroundTimer)
  const lateRetry = createShellPageDeadline(setForegroundTimer)
  const effects: string[] = []
  const running = new Set<Promise<void>>()
  const send = (event: MobileWebShellSessionEvent): void => {
    const before = shell.session
    const stepped = reduceMobileWebShellSession(before, event)
    shell.session = stepped.session
    if (stepped.session.flow !== before.flow) {
      downloads.forEach((controller) => controller.abort())
      downloads.clear()
      deadline.cancel()
      lateRetry.cancel()
    }
    for (const effect of stepped.effects) {
      effects.push(effect.kind)
      const context = {
        store,
        client: shell.host.client,
        hostId: 'host-1',
        hostKey: HOST_KEY,
        runtime,
        flow: stepped.session.flow,
        startedAt: 0,
        downloads,
        deadline,
        lateRetry,
        manifest,
        send
      }
      const work = runShellEffect(effect, context).finally(() => running.delete(work))
      running.add(work)
    }
  }
  const settle = async () => {
    while (running.size > 0) {
      await Promise.all(running)
    }
  }
  const paint = async () => {
    await settle()
    expect(shell.session.state.kind).toBe('ready')
    send({ type: 'document-started' })
    send({ type: 'document-loaded' })
    send({ type: 'page-ready' })
    send({ type: 'page-painted' })
    await settle()
  }
  const step = async (event: MobileWebShellSessionEvent) => {
    send(event)
    await settle()
  }
  send({ type: 'gates-changed', gates: on })
  return {
    shell,
    effects,
    paint,
    step,
    send,
    settle,
    delays: () => [...timers].map(({ delayMs }) => delayMs),
    fire: async () => {
      const [timer] = timers
      timers.delete(timer!)
      timer!.run()
      await settle()
    }
  }
}

const late = (fs: FakeGenerationFileSystem, host: Desktop) =>
  LATE.map((path) => fs.text(`${HOST_KEY}/generations/${host.manifest.buildId}/${path}`))
const manifestReads = (host: Desktop) =>
  host.calls.filter(({ method }) => method === 'mobileWeb.bundle.manifest').length

describe('late files, following only the effects a session asks for', () => {
  it('fetches them after a first download opens, without another manifest read', async () => {
    const fs = createFakeGenerationFileSystem()
    const host = desktop(FILES)
    const page = openShell(fs, host)
    await page.settle()
    expect(late(fs, host)).toEqual([null, null])

    await page.paint()

    expect(late(fs, host)).toEqual(['font', 'mark'])
    expect(manifestReads(host)).toBe(1)
    expect(page.delays()).toEqual([])
  })

  it.each([false, true])('fetches them on a reopen (asking the host first: %s)', async (first) => {
    const fs = createFakeGenerationFileSystem()
    const host = desktop(FILES)
    // Closed before it painted.
    await openShell(fs, host).settle()

    const again = openShell(fs, host, first ? CLOSED : OPEN)
    if (first) {
      again.shell.session = { ...again.shell.session, manifestFirst: true }
      await again.step({ type: 'gates-changed', gates: OPEN })
    }
    await again.paint()

    expect(late(fs, host)).toEqual(['font', 'mark'])
  })

  it('backs off after failures, stops, and fetches the rest once the link returns', async () => {
    const fs = createFakeGenerationFileSystem()
    const host = desktop(FILES)
    host.link.cutLate = true
    const page = openShell(fs, host)
    await page.paint()

    const waited: number[] = []
    while (page.delays().length > 0 && waited.length < 9) {
      waited.push(...page.delays())
      await page.fire()
    }
    expect(waited).toEqual([10_000, 30_000, 120_000, 300_000])
    expect(late(fs, host)).toEqual([null, null])
    const asked = host.calls.length
    // A status refresh on the same connection is not a reconnection.
    await page.step({ type: 'gates-changed', gates: { ...OPEN } })
    expect(host.calls.length).toBe(asked)

    host.link.cutLate = false
    await page.step({ type: 'gates-changed', gates: CLOSED })
    await page.step({ type: 'gates-changed', gates: OPEN })
    expect(late(fs, host)).toEqual(['font', 'mark'])
  })

  it('asks again on the next connection when the link dropped before the build was confirmed', async () => {
    const fs = createFakeGenerationFileSystem()
    const host = desktop(FILES)
    await openShell(fs, host).settle()
    host.link.cutAll = true
    const page = openShell(fs, host)
    await page.paint()
    expect(late(fs, host)).toEqual([null, null])

    host.link.cutAll = false
    await page.step({ type: 'gates-changed', gates: CLOSED })
    await page.step({ type: 'gates-changed', gates: OPEN })
    expect(late(fs, host)).toEqual(['font', 'mark'])
    expect(page.delays()).toEqual([])
  })

  it('stops downloading when the phone cannot store them, and tries again later', async () => {
    const fs = createFakeGenerationFileSystem()
    const host = desktop(FILES)
    fs.failWritesAt(`${HOST_KEY}/partial/arriving`)
    const page = openShell(fs, host)
    await page.paint()
    expect(page.delays()).toEqual([10_000])

    fs.failWritesAt(null)
    await page.fire()
    expect(late(fs, host)).toEqual(['font', 'mark'])
  })

  it('fetches them for the page that replaces a lost renderer', async () => {
    const fs = createFakeGenerationFileSystem()
    const host = desktop(FILES)
    const page = openShell(fs, host)
    await page.settle()
    await page.step({ type: 'shell-failed', reason: 'render-process-gone' })
    await page.paint()
    expect(late(fs, host)).toEqual(['font', 'mark'])
  })

  it('opens an update with its late files already there', async () => {
    const fs = createFakeGenerationFileSystem()
    const old = desktop(FILES)
    const page = openShell(fs, old)
    await page.paint()
    const next = desktop({ ...FILES, 'a.txt': 'bb', 'font.txt': 'newf' })
    page.shell.host = next
    await page.step({ type: 'app-resumed' })
    await page.step({ type: 'update-swap' })
    await page.paint()

    expect(page.shell.session.state).toMatchObject({ buildId: next.manifest.buildId })
    expect(late(fs, next)).toEqual(['newf', 'mark'])
  })
})
