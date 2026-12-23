import type { RpcBinarySender } from '../../runtime/rpc/transports/rpc-binary-sender'
import { createHash } from 'node:crypto'
import { decodeBrowserScreencastFrame } from '../../../shared/browser/screencast/browser-screencast-protocol'
import type { ActiveBrowserScreencastSubscriber } from '../../runtime/browser/screencast/browser-screencast-contracts'

export const desktopRelays = new Map<string, () => boolean>()
export const relaySockets = new WeakSet<object>()
export const desktopVideoSenders = new WeakMap<object, RpcBinarySender>()
const tiers = [
  [200, 1280, 800, 60],
  [350, 1280, 800, 60],
  [600, 1280, 800, 60],
  [700, 960, 600, 48],
  [1000, 640, 400, 32]
] as const
export function videoBudget(tier = 0) {
  const [minFrameIntervalMs, maxWidth, maxHeight, quality] = tiers[tier]!
  return { minFrameIntervalMs, maxWidth, maxHeight, quality, everyNthFrame: 1 }
}
export function relayVideo(subscriber: ActiveBrowserScreencastSubscriber, update: () => void) {
  let tier = 0,
    last = 0,
    changed = 0,
    hash = '',
    blockedAt = 0,
    warned = false
  return (bytes: Uint8Array) => {
    const now = performance.now()
    const congested =
      desktopRelays.get(subscriber.pairedDeviceId ?? '')?.() || bytes.length > 48 * 1024
    if (congested) {
      if (!blockedAt) {
        blockedAt = now
      }
      if (now - changed > 500 && tier < tiers.length - 1) {
        subscriber.budget = videoBudget(++tier)
        changed = now
        update()
      }
      if (!warned && now - blockedAt > 5000) {
        warned = true
        subscriber.emit?.({ type: 'error', message: 'desktop_video_congested' })
      }
      return 'backlogged'
    }
    blockedAt = 0
    if (now - last < subscriber.budget.minFrameIntervalMs) {
      return 'backlogged'
    }
    if (tier && now - changed > 10000) {
      subscriber.budget = videoBudget(--tier)
      changed = now
      update()
    }
    const frame = decodeBrowserScreencastFrame(bytes)
    if (!frame) {
      return 'dropped'
    }
    const digest = createHash('sha256').update(frame.image).digest('base64')
    if (hash === digest) {
      return 'dropped'
    }
    return () => {
      hash = digest
      last = now
    }
  }
}

export function deniedDesktopRequest(
  id: string,
  request: { method: string; executionHost?: unknown },
  ws?: object
) {
  return (
    id.startsWith('desktop:') &&
    (request.executionHost !== undefined ||
      request.method.startsWith('pairing.') ||
      (ws &&
        relaySockets.has(ws) &&
        /^files\.(readDocPreview|readPreview|readTerminalArtifactPreview|writeBase64|readChunk|copy|upload|download)/.test(
          request.method
        )))
  )
}
