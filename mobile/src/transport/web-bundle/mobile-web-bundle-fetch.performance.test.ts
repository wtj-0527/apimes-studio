import { createHash, randomFillSync } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeMobileWebBundleId } from '../../../../src/shared/mobile-web-bundle/manifest-contract'
import { fetchMobileWebBundle } from './mobile-web-bundle-fetch'
import { mobileWebBundleManifestRead } from './mobile-web-bundle-operations'
import type { MobileWebBundleAssetRead } from './mobile-web-bundle-reply-schemas'
import { runRpcOperation } from '../rpc/rpc-operation'
import type { RpcClient } from '../rpc/rpc-client-contract'

vi.mock('expo-crypto', async () => {
  const { createHash: hash } = await import('node:crypto')
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_algorithm: string, data: Uint8Array) => {
      const digested = hash('sha256').update(data).digest()
      return new Uint8Array(digested).buffer
    }
  }
})

// Guards relay-speed: opening the page over a relay with a 1 s round trip took 304 reads, four at a time.
// Reverting packs or late files brings the read counts below back to the old-host rows.

// Wire sizes of every file a phone downloads, from the page built at f1d0396fd0a.
// CHANGED are those that build shares with no file of e080f44ef3c, two merges earlier.
const CHANGED = [
  458198, 447695, 310240, 152880, 150693, 121940, 116187, 111257, 107961, 78094, 76300, 75456,
  54445, 49843, 45295, 34912, 33154, 32110, 31319, 30176, 23810, 21540, 20840, 19868, 19863, 19019,
  18380, 17599, 16186, 15994, 14128, 13629, 13384, 12651, 11116, 10937, 10055, 9757, 9616, 9543,
  9478, 9339, 8636, 8610, 8390, 8273, 8256, 8038, 7602, 7212, 6799, 6685, 6429, 6098, 5831, 5729,
  5380, 5001, 4902, 4888, 4638, 4325, 4077, 4023, 3891, 3628, 3533, 3200, 3111, 3079, 2819, 2787,
  2610, 2449, 2259, 2193, 2063, 1943, 1903, 1842, 1803, 1788, 1758, 1676, 1531, 1496, 1477, 1136,
  1126, 1028, 900, 812, 694, 478, 426, 426, 293, 216, 182, 89, 64, 55
]
const UNCHANGED = [
  208000, 91806, 63284, 53767, 40404, 36276, 28076, 26272, 25324, 23128, 16988, 16780, 16440, 16399,
  15196, 14696, 13568, 13272, 12216, 12028, 11348, 11316, 10861, 10344, 9644, 6912, 6908, 6150,
  5468, 5208, 4928, 4673, 4068, 3794, 3624, 2680, 2648, 2598, 2175, 1664, 1518, 1446, 1388, 1359,
  1346, 1264, 1261, 1148, 998, 988, 905, 822, 813, 787, 755, 726, 647, 642, 630, 603, 579, 578, 544,
  543, 519, 496, 469, 447, 412, 377, 376, 372, 181
]
const LATE = [
  1177916, 121738, 82201, 68301, 57704, 52829, 39993, 33576, 30999, 21965, 8306, 8166, 7534, 7282,
  7004, 6884, 6758, 6732, 6690, 6636, 6542, 6512, 6492, 6360, 6144, 6096, 6090, 5916, 5640, 5456,
  4696, 4672, 4440, 4434, 4136, 4100, 4082, 3974, 3902, 3860, 3854, 3778, 3720, 3716, 3502, 3430,
  3420, 3298, 3064, 3012
]

const WINDOW_BYTES = 48 * 1024
const PACK_BYTES = 64 * 1024

type Link = { roundTripMs: number; bytesPerMs: number }
const RELAY: Link = { roundTripMs: 1000, bytesPerMs: 220 }
const LAN: Link = { roundTripMs: 4, bytesPerMs: 30_000 }

type Read = { path: string; offset: number }

function sizedFiles(sizes: readonly number[], group: string) {
  return sizes.map((size, index) => ({
    path: index === 0 && group === 'changed' ? 'index.html' : `assets/${group}-${String(index)}`,
    bytes: randomFillSync(new Uint8Array(size)),
    late: group === 'late'
  }))
}

const FILES = [
  ...sizedFiles(CHANGED, 'changed'),
  ...sizedFiles(UNCHANGED, 'same'),
  ...sizedFiles(LATE, 'late')
]
const CONTENT = new Map(FILES.map((file) => [file.path, file.bytes]))
const ASSETS = FILES.map((file) => ({
  path: file.path,
  sha256: createHash('sha256').update(file.bytes).digest('hex'),
  byteLength: file.bytes.byteLength,
  contentType: 'text/plain',
  ...(file.late ? { late: true } : {})
}))
const ENTRY = new Map(ASSETS.map((asset) => [asset.path, asset]))

/** A desktop behind one link: replies share its bandwidth in the order they were asked, on a fake clock. */
function linkedHost(link: Link, host: 'old' | 'new') {
  const buildId = computeMobileWebBundleId(ASSETS)
  const manifest = {
    schemaVersion: 1,
    buildId,
    minCompatibleRuntimeProtocolVersion: 2,
    runtimeProtocolVersion: 2,
    entrypoint: 'index.html',
    totalBytes: ASSETS.reduce((sum, asset) => sum + asset.byteLength, 0),
    assets:
      host === 'new'
        ? ASSETS
        : ASSETS.map(({ path, sha256, byteLength, contentType }) => ({
            path,
            sha256,
            byteLength,
            contentType
          }))
  }
  const windowOf = ({ path, offset }: Read) => {
    const bytes = CONTENT.get(path)!
    const slice = bytes.subarray(offset, offset + WINDOW_BYTES)
    return {
      buildId,
      path,
      offset,
      assetByteLength: bytes.byteLength,
      sha256: ENTRY.get(path)!.sha256,
      eof: offset + slice.byteLength >= bytes.byteLength,
      encoding: 'identity',
      dataBase64: Buffer.from(slice).toString('base64')
    }
  }
  const answer = (method: string, params: unknown): unknown => {
    if (method === 'mobileWeb.bundle.manifest') {
      return {
        manifest,
        chunkBytes: WINDOW_BYTES,
        rangeBytes: WINDOW_BYTES,
        ...(host === 'new' ? { packBytes: PACK_BYTES } : {})
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader under test is the only caller of this fake.
    const asked = params as Read & { windows: Read[] }
    return method === 'mobileWeb.bundle.pack'
      ? { windows: asked.windows.map(windowOf) }
      : windowOf(asked)
  }
  const traffic = { reads: 0, wireBytes: 0, mostInFlight: 0 }
  let inFlight = 0
  let linkFreeAt = 0
  const client: RpcClient = {
    sendRequest: async (method: string, params?: unknown) => {
      const response = {
        id: 'rpc',
        ok: true as const,
        result: answer(method, params),
        _meta: { runtimeId: 'desktop' }
      }
      // As the desktop sends it: gzipped JSON, which takes base64's overhead back out.
      const wireBytes = gzipSync(JSON.stringify(response), { level: 1 }).byteLength
      inFlight += 1
      traffic.reads += 1
      traffic.wireBytes += wireBytes
      traffic.mostInFlight = Math.max(traffic.mostInFlight, inFlight)
      const askedAt = Date.now() + link.roundTripMs / 2
      linkFreeAt = Math.max(linkFreeAt, askedAt) + wireBytes / link.bytesPerMs
      await new Promise((resolve) =>
        // ast-grep-ignore: test-no-real-time-wait -- the simulated link's delay, on the fake clock beforeEach installs.
        setTimeout(resolve, linkFreeAt + link.roundTripMs / 2 - Date.now())
      )
      inFlight -= 1
      return response
    },
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getState: () => 'connected',
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => 1,
    onStateChange: () => () => {},
    notifyForeground: () => {},
    close: () => {}
  }
  return { client, traffic }
}

async function onFakeClock<T>(work: Promise<T>): Promise<T> {
  let settled = false
  void work.then(
    () => (settled = true),
    () => (settled = true)
  )
  while (!settled) {
    await vi.advanceTimersToNextTimerAsync()
  }
  return work
}

type Options = Omit<Parameters<typeof fetchMobileWebBundle>[0], 'client' | 'opened' | 'only'>

/** Reads and simulated time of a manifest read plus one download. */
async function simulate(
  link: Link,
  host: 'old' | 'new',
  { onlyPaths, ...options }: Options & { onlyPaths?: readonly string[] }
) {
  vi.setSystemTime(0)
  const { client, traffic } = linkedHost(link, host)
  await onFakeClock(
    (async () => {
      const opened = await runRpcOperation(client, mobileWebBundleManifestRead, null)
      const only = opened.manifest.assets.filter((asset) => onlyPaths?.includes(asset.path))
      await fetchMobileWebBundle({ client, opened, ...options, ...(onlyPaths ? { only } : {}) })
    })()
  )
  return { ...traffic, simulatedMs: Math.round(Date.now()) }
}

type Simulated = Awaited<ReturnType<typeof simulate>>

// MOBILE_WEB_BUNDLE_REPORT=1 prints the simulated figures; times are never asserted.
function report(name: string, before: Simulated | null, after: Simulated): void {
  if (process.env.MOBILE_WEB_BUNDLE_REPORT === '1') {
    console.log(name, JSON.stringify({ before, after }))
  }
}

const cached = (test: (path: string) => boolean): Options['reusable'] => ({
  has: (asset: MobileWebBundleAssetRead) => test(asset.path),
  check: async () => true
})
const CHANGED_PATHS = new Set(FILES.slice(0, CHANGED.length).map((file) => file.path))
const CACHED_BEFORE_UPDATE = cached((path) => !CHANGED_PATHS.has(path))
const LATE_PATHS = ASSETS.filter((asset) => 'late' in asset).map((asset) => asset.path)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('page download over a slow relay', () => {
  it('opens a first download in 64 reads instead of 305', async () => {
    const before = await simulate(RELAY, 'old', { leaveLate: true })
    const after = await simulate(RELAY, 'new', { leaveLate: true })
    report('relay, first download until the page opens', before, after)
    expect(before.reads).toBe(305)
    expect(after.reads).toBe(64)
  })

  it('fetches what an open page still lacks two reads at a time', async () => {
    const late = await simulate(RELAY, 'new', { onlyPaths: LATE_PATHS, background: true })
    report('relay, late files behind the open page', null, late)
    expect(late).toMatchObject({ reads: 35, mostInFlight: 2 })
  })

  it('keeps two background downloads on one connection to two reads between them', async () => {
    const { client, traffic } = linkedHost(RELAY, 'new')
    const opened = await onFakeClock(runRpcOperation(client, mobileWebBundleManifestRead, null))
    const half = (late: boolean) =>
      fetchMobileWebBundle({
        client,
        opened,
        only: opened.manifest.assets.filter((asset) => (asset.late === true) === late),
        background: true
      })
    await onFakeClock(Promise.all([half(true), half(false)]))
    expect(traffic.mostInFlight).toBe(2)
  })

  it('downloads an update in 52 reads instead of 146', async () => {
    const before = await simulate(RELAY, 'old', { reusable: CACHED_BEFORE_UPDATE })
    const after = await simulate(RELAY, 'new', { reusable: CACHED_BEFORE_UPDATE })
    const background = await simulate(RELAY, 'new', {
      reusable: CACHED_BEFORE_UPDATE,
      background: true
    })
    report('relay, update before the page opens', before, after)
    report('relay, update behind an open page', before, background)
    expect(before.reads).toBe(146)
    expect(after.reads).toBe(52)
    expect(background).toMatchObject({ reads: 52, mostInFlight: 2 })
  })

  it('asks a nearby desktop for no more than before', async () => {
    const before = await simulate(LAN, 'old', {})
    const after = await simulate(LAN, 'new', {})
    report('LAN, whole download', before, after)
    report(
      'LAN, update behind an open page',
      await simulate(LAN, 'old', { reusable: CACHED_BEFORE_UPDATE, background: true }),
      await simulate(LAN, 'new', { reusable: CACHED_BEFORE_UPDATE, background: true })
    )
    expect(after.reads).toBe(97)
    expect(after.wireBytes).toBeLessThanOrEqual(before.wireBytes)
  })
})
