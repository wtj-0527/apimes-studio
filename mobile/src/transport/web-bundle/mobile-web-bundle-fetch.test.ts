import { sha256 } from '@noble/hashes/sha256'
import { describe, expect, it, vi } from 'vitest'
import { computeMobileWebBundleId } from '../../../../src/shared/mobile-web-bundle/manifest-contract'
import { createFakeGenerationFileSystem } from '../../mobile-web-shell/generations/generation-file-system-fake'
import { createGenerationStore } from '../../mobile-web-shell/generations/generation-store'
import { deriveHostCacheKey } from '../../mobile-web-shell/generations/host-cache-key'
import { fetchMobileWebBundle } from './mobile-web-bundle-fetch'
import { MobileWebBundleFetchError } from './mobile-web-bundle-fetch-refusal'
import type { MobileWebBundleAssetRead } from './mobile-web-bundle-reply-schemas'

import type { RpcClient } from '../rpc/rpc-client-contract'
import type { RpcResponse } from '../rpc/rpc-wire-types'

// Hashed before it resolves, as the native module's synchronous digest is.
vi.mock('expo-crypto', async () => {
  const { sha256: hash } = await import('@noble/hashes/sha256')
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digest: async (_algorithm: string, data: Uint8Array) => hash(data).buffer
  }
})

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function encodeBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

type HostCall = { method: string; params: unknown }

type HostOptions = {
  chunkBytes?: number
  buildId?: string
  intercept?: (call: HostCall) => unknown
  onInFlight?: (inFlight: number) => void
  catalogs?: readonly string[]
  // A desktop that answers packs, whose windows are cut on the same grid.
  packBytes?: number
  late?: readonly string[]
}

/** Box first, so params that are not an object read as absent instead of throwing. */
function paramField(params: unknown, key: string): unknown {
  const boxed: Record<string, unknown> = Object(params)
  return boxed[key]
}

function bundleHost(files: Record<string, string>, options: HostOptions = {}) {
  const chunkBytes = options.chunkBytes ?? 4
  const bytes = new Map(Object.entries(files).map(([path, text]) => [path, bytesOf(text)]))
  const assets = [...bytes.entries()]
    .map(([path, content]): MobileWebBundleAssetRead => ({
      path,
      sha256: toHex(sha256(content)),
      byteLength: content.byteLength,
      contentType: 'text/plain',
      ...(options.catalogs?.includes(path) ? { kind: 'catalog' } : {}),
      ...(options.late?.includes(path) ? { late: true } : {})
    }))
    .sort((left, right) => (left.path < right.path ? -1 : 1))
  // Derive fixture ids from final asset lists unless the test explicitly selects a mismatch.
  const buildId = options.buildId ?? computeMobileWebBundleId(assets)
  const manifest = {
    schemaVersion: 1,
    buildId,
    desktopVersion: '1.4.200',
    minCompatibleRuntimeProtocolVersion: 2,
    runtimeProtocolVersion: 2,
    entrypoint: assets[0]!.path,
    totalBytes: assets.reduce((total, entry) => total + entry.byteLength, 0),
    assets
  }
  const calls: HostCall[] = []
  let inFlight = 0

  const answer = (method: string, params: unknown): unknown => {
    if (method === 'mobileWeb.bundle.manifest') {
      return options.packBytes === undefined
        ? { manifest, chunkBytes }
        : { manifest, chunkBytes, rangeBytes: chunkBytes, packBytes: options.packBytes }
    }
    if (method === 'mobileWeb.bundle.pack') {
      const windows = paramField(params, 'windows')
      return { windows: Array.isArray(windows) ? windows.map((each) => windowOf(each)) : [] }
    }
    return windowOf(params)
  }
  const windowOf = (params: unknown) => {
    const path = String(paramField(params, 'path'))
    const offset = Number(paramField(params, 'offset'))
    const content = bytes.get(path)!
    const slice = content.subarray(offset, offset + chunkBytes)
    return {
      buildId,
      path,
      offset,
      assetByteLength: content.byteLength,
      sha256: toHex(sha256(content)),
      dataBase64: encodeBase64(slice),
      ...(options.packBytes === undefined ? {} : { encoding: 'identity' }),
      eof: offset + slice.byteLength >= content.byteLength
    }
  }

  const client: RpcClient = {
    sendRequest: vi.fn(async (method: string, params?: unknown): Promise<RpcResponse> => {
      const call: HostCall = { method, params: params ?? {} }
      calls.push(call)
      inFlight += 1
      options.onInFlight?.(inFlight)
      try {
        await new Promise((resolve) => setTimeout(resolve, 0))
        const replaced = options.intercept?.(call)
        const result = replaced === undefined ? answer(method, call.params) : replaced
        if (result instanceof Error) {
          return {
            id: 'rpc-1',
            ok: false,
            error: { code: 'invalid_argument', message: result.message },
            _meta: { runtimeId: 'runtime-1' }
          }
        }
        return { id: 'rpc-1', ok: true, result, _meta: { runtimeId: 'runtime-1' } }
      } finally {
        inFlight -= 1
      }
    }),
    subscribe: vi.fn(() => () => {}),
    updateTerminalSubscriptionViewport: vi.fn(),
    getState: () => 'connected',
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => 1,
    onStateChange: () => () => {},
    notifyForeground: vi.fn(),
    close: vi.fn()
  }
  return { client, calls, manifest }
}

async function refusalOf(failed: Promise<unknown>): Promise<string | null> {
  const error = await failed.then(
    () => null,
    (thrown: unknown) => thrown
  )
  return error instanceof MobileWebBundleFetchError ? error.refusal : null
}

describe('fetchMobileWebBundle', () => {
  it('fails when a reassembled asset does not hash to the manifest entry', async () => {
    const host = bundleHost(
      { 'index.html': 'abcdef' },
      {
        chunkBytes: 3,
        intercept: (call) =>
          call.method === 'mobileWeb.bundle.chunk' && paramField(call.params, 'offset') === 3
            ? {
                buildId: host.manifest.buildId,
                path: 'index.html',
                offset: 3,
                assetByteLength: 6,
                sha256: toHex(sha256(bytesOf('abcdef'))),
                dataBase64: encodeBase64(bytesOf('XYZ')),
                eof: true
              }
            : undefined
      }
    )

    const failed = fetchMobileWebBundle({ client: host.client })
    await expect(failed).rejects.toThrow(/index\.html hashed [0-9a-f]{64}, not/)
    expect(await refusalOf(failed)).toBe('asset-checksum-mismatch')
  })

  it('reads only what a failed fetch of the same build did not verify', async () => {
    const store = createGenerationStore({ fileSystem: createFakeGenerationFileSystem() })
    const hostKey = deriveHostCacheKey('host-a')
    let linkUp = false
    const host = bundleHost(
      { 'a.txt': 'aaaaaaaa', 'b.txt': 'bb' },
      {
        intercept: (call) =>
          !linkUp && paramField(call.params, 'path') === 'b.txt' ? new Error('link cut') : undefined
      }
    )
    const fetchBuild = async () =>
      fetchMobileWebBundle({
        client: host.client,
        reusable: await store.openReusableAssets(hostKey, host.manifest)
      })

    await expect(fetchBuild()).rejects.toThrow('link cut')
    linkUp = true
    host.calls.length = 0
    const fetched = await fetchBuild()

    expect(fetched.reused).toEqual(['a.txt'])
    expect(host.calls.map((call) => paramField(call.params, 'path') ?? call.method)).toEqual([
      'mobileWeb.bundle.manifest',
      'b.txt'
    ])
  })

  const textsOf = (assets: ReadonlyMap<string, Uint8Array>) =>
    Object.fromEntries([...assets].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]))
  const readsOf = (calls: readonly HostCall[]) =>
    calls.map(({ method, params }) => {
      const windows = paramField(params, 'windows')
      return [
        method.replace('mobileWeb.bundle.', ''),
        ...(Array.isArray(windows) ? windows : [params]).flatMap(
          (each) => paramField(each, 'path') ?? []
        )
      ]
    })

  it('reads again, by itself, the one file of a pack that arrived damaged', async () => {
    const files = { 'a.txt': 'aa', 'b.txt': 'bb', 'c.txt': 'cc' }
    const host = bundleHost(files, {
      packBytes: 8,
      intercept: (call) =>
        call.method === 'mobileWeb.bundle.pack'
          ? {
              windows: Object.entries(files).map(([path, text]) => ({
                buildId: host.manifest.buildId,
                path,
                offset: 0,
                assetByteLength: 2,
                sha256: toHex(sha256(bytesOf(text))),
                dataBase64: encodeBase64(bytesOf(path === 'b.txt' ? 'XX' : text)),
                encoding: 'identity',
                eof: true
              }))
            }
          : undefined
    })

    const fetched = await fetchMobileWebBundle({ client: host.client })

    expect(textsOf(fetched.assets)).toEqual(files)
    expect(readsOf(host.calls)).toEqual([
      ['manifest'],
      ['pack', 'a.txt', 'b.txt', 'c.txt'],
      ['range', 'b.txt']
    ])
  })

  it('asks a desktop that offers no packs for one window at a time', async () => {
    const files = { 'a.txt': 'aa', 'b.txt': 'bb' }
    const host = bundleHost(files)

    const fetched = await fetchMobileWebBundle({ client: host.client, leaveLate: true })

    expect(textsOf(fetched.assets)).toEqual(files)
    expect(fetched.late).toEqual([])
    expect(readsOf(host.calls)).toEqual([['manifest'], ['chunk', 'a.txt'], ['chunk', 'b.txt']])
  })

  it('stores a build without its late files, then adds them to it after a relaunch', async () => {
    const fileSystem = createFakeGenerationFileSystem()
    const hostKey = deriveHostCacheKey('host-a')
    const host = bundleHost(
      { 'a.txt': 'aa', 'font.txt': 'ff', 'mark.txt': 'mm' },
      { packBytes: 8, late: ['font.txt', 'mark.txt'] }
    )
    const { buildId } = host.manifest
    const first = createGenerationStore({ fileSystem })
    const opening = await fetchMobileWebBundle({ client: host.client, leaveLate: true })
    expect(textsOf(opening.assets)).toEqual({ 'a.txt': 'aa' })
    await first.activateStaged(await first.stageGeneration(hostKey, opening))

    const relaunched = createGenerationStore({ fileSystem })
    const active = await relaunched.readActiveGeneration(hostKey)
    expect(active?.buildId).toBe(buildId)
    const [font, mark] = await relaunched.missingLateAssets(hostKey, buildId)
    expect([font?.path, mark?.path]).toEqual(['font.txt', 'mark.txt'])

    await relaunched.addLateAsset(hostKey, buildId, font!, bytesOf('ff'))
    // A build that is no longer the active one takes nothing.
    await relaunched.addLateAsset(hostKey, 'f'.repeat(64), mark!, bytesOf('mm'))

    expect(fileSystem.text(`${hostKey}/generations/${buildId}/font.txt`)).toBe('ff')
    expect(await relaunched.missingLateAssets(hostKey, buildId)).toEqual([mark])
  })
})
