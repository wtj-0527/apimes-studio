import { MOBILE_WEB_BUNDLE_PACK_MAX_WINDOWS } from '../../../../src/shared/mobile-web-bundle/bundle-rpc-contract'
import type { MobileWebBundleAssetRead } from './mobile-web-bundle-reply-schemas'
import {
  windowSlotBytes,
  type MobileWebBundleWindowStream
} from './mobile-web-bundle-window-checks'
import type { MobileWebBundleWindowReader } from './mobile-web-bundle-window-reader'

export type AssetReassembly = {
  readonly entry: MobileWebBundleAssetRead
  readonly stream: MobileWebBundleWindowStream
  whole: Uint8Array<ArrayBuffer> | null
  outstandingWindows: number
  // The first window that would not decode; the file is settled once its other windows are in.
  damage: unknown
  reread: boolean
}

export type PlannedWindow = { readonly asset: AssetReassembly; readonly offset: number }

function windowsOf(asset: AssetReassembly, windowBytes: number): PlannedWindow[] {
  // Reserve one read even for an empty file.
  const count = Math.max(1, Math.ceil(asset.stream.byteLength / windowBytes))
  return Array.from({ length: count }, (_, index) => ({ asset, offset: index * windowBytes }))
}

// One entry per request, largest file first. Where the host takes packs, small files fill the room large windows leave.
export function planAssetReads(
  entries: readonly MobileWebBundleAssetRead[],
  reader: Pick<MobileWebBundleWindowReader, 'streamLength' | 'windowBytes' | 'packBytes'>
): PlannedWindow[][] {
  const { windowBytes, packBytes } = reader
  const windows = entries
    .map((entry): AssetReassembly => ({
      entry,
      stream: { path: entry.path, byteLength: reader.streamLength(entry) },
      whole: null,
      outstandingWindows: 0,
      damage: null,
      reread: false
    }))
    .sort((a, b) => b.stream.byteLength - a.stream.byteLength)
    .flatMap((asset) => {
      const planned = windowsOf(asset, windowBytes)
      asset.outstandingWindows = planned.length
      return planned
    })
  if (packBytes === null) {
    return windows.map((window) => [window])
  }
  const packs: { windows: PlannedWindow[]; room: number }[] = []
  for (const window of windows) {
    const bytes = windowSlotBytes(window.asset.stream, window.offset, windowBytes)
    const open = packs.find(
      (pack) => pack.room >= bytes && pack.windows.length < MOBILE_WEB_BUNDLE_PACK_MAX_WINDOWS
    )
    if (open === undefined) {
      packs.push({ windows: [window], room: packBytes - bytes })
    } else {
      open.windows.push(window)
      open.room -= bytes
    }
  }
  return packs.map((pack) => pack.windows)
}

// A damaged file's own reads, one window each; null once it has had its second chance.
export function planReread(asset: AssetReassembly, windowBytes: number): PlannedWindow[][] | null {
  if (asset.reread) {
    return null
  }
  asset.reread = true
  asset.damage = null
  const windows = windowsOf(asset, windowBytes)
  asset.outstandingWindows = windows.length
  return windows.map((window) => [window])
}
