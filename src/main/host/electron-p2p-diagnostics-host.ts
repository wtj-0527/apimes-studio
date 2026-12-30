import { CHANNEL_STATS, watchChannel } from '../apimes/p2p/channel-stats'
import type { Attempt } from '../apimes/p2p/phone-stats'
import type { PeerSocket } from '../../shared/apimes/p2p/peer-socket'
// APIMes fork layer: the desktop end of the development-only P2P diagnostic (see
// shared/apimes/p2p/p2p-diagnostics-contract), Electron's side of apimes/p2p/p2p-diagnostics-port.. WebRTC runs in one hidden helper window so main
// needs no native module; the window opens on the first test and closes when no test is left.
import { randomUUID } from 'node:crypto'
import { session, type BrowserWindow } from 'electron'
import { openHiddenHelperWindow } from '../browser/hidden-helper-window'
import {
  P2P_DIAGNOSTICS_GATHER_GRACE_MS,
  P2P_DIAGNOSTICS_GATHER_TIMEOUT_MS,
  P2P_DIAGNOSTICS_SESSION_TTL_MS,
  P2P_DIAGNOSTICS_STUN_URLS,
  classifyNatMapping,
  sdpCandidateLines,
  type P2pDiagnosticsOpenResult
} from '../../shared/apimes/p2p/p2p-diagnostics-contract'
import { P2P_DIAGNOSTICS_PAGE_SCRIPT } from '../apimes/p2p/p2p-diagnostics-page-script'
import type { P2pDiagnosticsPort } from '../apimes/p2p/p2p-diagnostics-port'

const MAX_SESSIONS = 4

type ActiveSession = {
  attempt?: Attempt
  unsubscribe: () => void
  key: string
  connection?: string
  sessionId: string
  expires: ReturnType<typeof setTimeout>
}

export class P2pDiagnosticsHost implements P2pDiagnosticsPort {
  private window: BrowserWindow | null = null
  private ready: Promise<BrowserWindow> | null = null
  async session(offer: string, attach: (socket: PeerSocket) => void, attempt?: Attempt) {
    const { answerPeer } = await import('./electron-peer-session')
    return answerPeer(offer, attach, attempt)
  }
  readonly share: P2pDiagnosticsPort['share'] = {
    answer: async (offer, attach) => {
      const { answerSharePeer } = await import('./electron-share-peer')
      return answerSharePeer(offer, attach)
    },
    dial: async (...args) => {
      const { dialSharePeer } = await import('./electron-share-peer')
      return dialSharePeer(...args)
    }
  }
  // One test per phone: a new one from the same phone replaces its last.
  private readonly byDevice = new Map<string, ActiveSession>()

  async open(
    deviceId: string,
    sessionId: string,
    offerSdp: string,
    connection?: string,
    signal?: AbortSignal,
    attempt?: Attempt
  ): Promise<P2pDiagnosticsOpenResult> {
    const previous = this.byDevice.get(deviceId)
    if (previous) {
      this.close(deviceId, previous.sessionId)
    }
    if (this.byDevice.size >= MAX_SESSIONS) {
      return { ok: false, reason: 'busy' }
    }
    let window: BrowserWindow
    try {
      window = await this.page()
    } catch {
      return { ok: false, reason: 'desktop-unsupported' }
    }
    if (signal?.aborted) {
      if (window === this.window && this.byDevice.size === 0) {
        this.dispose()
      }
      return { ok: false, reason: 'failed' }
    }
    if (
      this.byDevice.has(deviceId) ||
      this.byDevice.size >= MAX_SESSIONS ||
      window !== this.window
    ) {
      return { ok: false, reason: 'busy' }
    }
    const key = randomUUID()
    const expires = setTimeout(() => {
      attempt?.end('timeout')
      this.close(deviceId, sessionId)
    }, P2P_DIAGNOSTICS_SESSION_TTL_MS)
    const close = () => this.close(deviceId, sessionId)
    signal?.addEventListener('abort', close, { once: true })
    this.byDevice.set(deviceId, {
      key,
      attempt,
      connection,
      sessionId,
      expires,
      unsubscribe: () => signal?.removeEventListener('abort', close)
    })
    try {
      const args = {
        sessionId: key,
        download: !!connection,
        offerSdp,
        stunUrls: [...P2P_DIAGNOSTICS_STUN_URLS],
        gatherMs: P2P_DIAGNOSTICS_GATHER_TIMEOUT_MS,
        graceMs: P2P_DIAGNOSTICS_GATHER_GRACE_MS,
        ttlMs: P2P_DIAGNOSTICS_SESSION_TTL_MS
      }
      const answers = Promise.all([
        window.webContents.executeJavaScript(
          `globalThis.__apimesP2p.open(${JSON.stringify(args)})`
        ),
        connection
          ? []
          : window.webContents.executeJavaScript(
              `globalThis.__apimesP2p.probe(${JSON.stringify(args)})`
            )
      ])
      if (attempt) {
        watchChannel((script) => window.webContents.executeJavaScript(script), key, attempt)
      }
      const [answer, probeLines]: unknown[] = await answers
      const answerSdp =
        typeof answer === 'object' && answer !== null && 'answerSdp' in answer
          ? String(answer.answerSdp)
          : ''
      if (this.byDevice.get(deviceId)?.key !== key) {
        return { ok: false, reason: 'failed' }
      }
      if (!answerSdp) {
        this.close(deviceId, sessionId)
        return { ok: false, reason: 'failed' }
      }
      attempt?.answered(offerSdp, answerSdp)
      if (typeof answer === 'object' && answer && 'complete' in answer) {
        attempt?.downloadAnswered(answer.complete === true)
      }
      return {
        ok: true,
        answerSdp,
        desktopNat: classifyNatMapping(
          Array.isArray(probeLines) ? probeLines.map(String) : sdpCandidateLines(answerSdp)
        )
      }
    } catch {
      this.close(deviceId, sessionId)
      return { ok: false, reason: 'failed' }
    }
  }

  private sending = 0
  async send(device: string, connection: string, sessionId: string, id: number, data: string) {
    const active = this.byDevice.get(device)
    if (
      !active ||
      active.connection !== connection ||
      active.sessionId !== sessionId ||
      !this.window ||
      this.sending >= 8
    ) {
      return false
    }
    this.sending++
    try {
      return (
        (await this.window.webContents.executeJavaScript(
          `globalThis.__apimesP2p.send(${JSON.stringify([active.key, id, data])})`
        )) === true
      )
    } finally {
      this.sending--
    }
  }
  close(deviceId: string, sessionId: string): void {
    const active = this.byDevice.get(deviceId)
    if (!active || active.sessionId !== sessionId) {
      return
    }
    active.attempt?.end()
    active.unsubscribe()
    clearTimeout(active.expires)
    this.byDevice.delete(deviceId)
    const window = this.window
    if (window && !window.isDestroyed()) {
      void window.webContents
        .executeJavaScript(`globalThis.__apimesP2p.close(${JSON.stringify(active.key)})`)
        .catch(() => {})
    }
    if (this.byDevice.size === 0) {
      this.dispose()
    }
  }

  private page(): Promise<BrowserWindow> {
    this.ready ??= (async () => {
      const window = openHiddenHelperWindow(session.fromPartition('apimes-p2p-diagnostics'))
      this.window = window
      window.on('closed', () => {
        if (this.window !== window) {
          return
        }
        this.window = null
        this.ready = null
      })
      await window.loadURL('about:blank')
      await window.webContents.executeJavaScript(CHANNEL_STATS + P2P_DIAGNOSTICS_PAGE_SCRIPT)
      return window
    })().catch((error: unknown) => {
      this.dispose()
      throw error
    })
    return this.ready
  }

  private dispose(): void {
    const window = this.window
    this.window = null
    this.ready = null
    if (window && !window.isDestroyed()) {
      window.destroy()
    }
  }
}

let host: P2pDiagnosticsHost | null = null

export function p2pDiagnosticsHost(): P2pDiagnosticsHost {
  host ??= new P2pDiagnosticsHost()
  return host
}
