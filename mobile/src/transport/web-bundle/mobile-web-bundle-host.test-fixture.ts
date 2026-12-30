import { sha256 } from '@noble/hashes/sha256'
import { vi } from 'vitest'
import { computeMobileWebBundleId } from '../../../../src/shared/mobile-web-bundle/manifest-contract'
import type { RpcClient } from '../rpc/rpc-client-contract'
import type { RpcResponse } from '../rpc/rpc-wire-types'
import type { MobileWebBundleAssetRead } from './mobile-web-bundle-reply-schemas'

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function encodeBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

export function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export type HostCall = { method: string; params: unknown }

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
export function paramField(params: unknown, key: string): unknown {
  const boxed: Record<string, unknown> = Object(params)
  return boxed[key]
}

/** A desktop serving these files as its page, on a grid of small windows. */
export function bundleHost(files: Record<string, string>, options: HostOptions = {}) {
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
    minCompatibleRuntimeProtocolVersion: 1,
    runtimeProtocolVersion: 1,
    pageVersion: 4,
    entrypoint: assets[0]!.path,
    totalBytes: assets.reduce((total, entry) => total + entry.byteLength, 0),
    assets,
    routes: [{ pathname: '/h/[hostId]', grants: [] }]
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
