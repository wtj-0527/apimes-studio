// APIMes fork layer: the paired desktop's own updater, for Edit computer's APIMes Studio section.
// MOCK_HOST_UPDATE=1 turns it on; the mode file picks what the desktop is, read on every call:
//   available (default) a packaged desktop with a newer release on the feed
//   current             a packaged desktop already on the newest release
//   old                 a desktop too old to take updates from a phone (no updater capabilities)
//   dev                 a development build (unpackaged-build)
//   manual              a headless server whose service manager owns the install
// Check, download and install play out in time; install closes the socket and refuses phones
// for MOCK_HOST_UPDATE_RESTART_MS, then comes back on the new version as a new runtime.
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import {
  MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  RUNTIME_PROTOCOL_VERSION
} from '../../src/shared/remote-runtime/protocol/protocol-version'
import type { RpcRequest, RpcResponse } from './mock-server-rpc-handlers'

const enabled = process.env.MOCK_HOST_UPDATE === '1'
const MODE_FILE =
  process.env.MOCK_HOST_UPDATE_MODE_FILE ?? join(tmpdir(), 'orca-mock-host-update-mode')
const ms = (name: string, fallback: number): number => {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value >= 0 ? value : fallback
}
const CHECK_MS = ms('MOCK_HOST_UPDATE_CHECK_MS', 2500)
const DOWNLOAD_MS = ms('MOCK_HOST_UPDATE_DOWNLOAD_MS', 20_000)
const RESTART_MS = ms('MOCK_HOST_UPDATE_RESTART_MS', 8000)
const NEXT_VERSION = process.env.MOCK_HOST_UPDATE_NEXT ?? '1.4.215'

type Mode = 'available' | 'current' | 'old' | 'dev' | 'manual'

function mode(): Mode {
  try {
    const raw = readFileSync(MODE_FILE, 'utf-8').trim()
    return raw === 'current' || raw === 'old' || raw === 'dev' || raw === 'manual'
      ? raw
      : 'available'
  } catch {
    return 'available'
  }
}

const host = {
  appVersion: process.env.MOCK_HOST_UPDATE_VERSION ?? '1.4.214',
  runtimeId: 'mock-runtime',
  checkStartedAt: 0,
  checked: false,
  downloadStartedAt: 0,
  downloaded: false,
  restartingUntil: 0
}

/** True while the mock desktop is "restarting": mock-server refuses phones until then. */
export function mockHostRestarting(): boolean {
  return enabled && Date.now() < host.restartingUntil
}

function support() {
  const current = mode()
  if (current === 'dev') {
    return { installMode: 'interactive', automatic: false, reason: 'unpackaged-build' }
  }
  if (current === 'manual') {
    return {
      installMode: 'unsupported-headless-serve',
      automatic: false,
      reason: 'manual-service-update-required'
    }
  }
  return { installMode: 'interactive', automatic: true, reason: 'available' }
}

function status(): Record<string, unknown> {
  const now = Date.now()
  if (host.downloaded) {
    return { state: 'downloaded', version: NEXT_VERSION }
  }
  if (host.downloadStartedAt > 0) {
    const percent = Math.min(100, ((now - host.downloadStartedAt) / DOWNLOAD_MS) * 100)
    if (percent >= 100) {
      host.downloaded = true
      return { state: 'downloaded', version: NEXT_VERSION }
    }
    return { state: 'downloading', version: NEXT_VERSION, percent }
  }
  if (!host.checked) {
    return { state: 'idle' }
  }
  if (now - host.checkStartedAt < CHECK_MS) {
    return { state: 'checking', userInitiated: true }
  }
  if (mode() !== 'available' || host.appVersion === NEXT_VERSION) {
    return { state: 'not-available', userInitiated: true }
  }
  return {
    state: 'available',
    version: NEXT_VERSION,
    changelog: {
      release: {
        title: `APIMes Studio ${NEXT_VERSION}`,
        description:
          '· 手机端可以远程检查和安装电脑的更新\n· Bot 会话列表加载更快\n· 修复了若干连接问题',
        releaseNotesUrl: 'https://www.apimes.com/studio/changelog'
      },
      releasesBehind: 1
    }
  }
}

function snapshot() {
  return {
    appVersion: host.appVersion,
    runtimeId: host.runtimeId,
    support: support(),
    status: status(),
    pinnedVersionSupported: true
  }
}

export function handleMockHostUpdateRequest(
  request: RpcRequest,
  respond: (response: RpcResponse) => void,
  success: (id: string, result: unknown) => RpcResponse,
  error: (id: string, code: string, message: string) => RpcResponse,
  ws: WebSocket
): boolean {
  if (!enabled) {
    return false
  }
  // The replacement process answers once the restart is over, on the new version.
  if (host.restartingUntil > 0 && Date.now() >= host.restartingUntil) {
    Object.assign(host, {
      appVersion: NEXT_VERSION,
      runtimeId: `mock-runtime-${NEXT_VERSION}`,
      checked: false,
      downloadStartedAt: 0,
      downloaded: false,
      restartingUntil: 0
    })
  }
  const old = mode() === 'old'
  switch (request.method) {
    case 'status.get':
      respond(
        success(request.id, {
          runtimeId: host.runtimeId,
          protocolVersion: RUNTIME_PROTOCOL_VERSION,
          minCompatibleMobileVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
          appVersion: host.appVersion,
          hostPlatform: 'darwin',
          capabilities: [
            'accounts.codex-reset-credit.v1',
            'mobile.tasks.v1',
            ...(old
              ? []
              : ['updater.remote-control.v1', 'updater.mobile.v1', 'updater.pinned-version.v1'])
          ],
          ...(old ? {} : { remoteUpdateSupport: support() }),
          graphStatus: 'ready',
          windowCount: 1,
          tabCount: 2,
          terminalCount: 2
        })
      )
      return true
    case 'updater.getStatus':
      if (old) {
        respond(error(request.id, 'method_not_found', 'Unknown method'))
        return true
      }
      respond(success(request.id, snapshot()))
      return true
    case 'updater.check':
      if (!snapshot().support.automatic) {
        respond(error(request.id, 'internal_error', 'remote_update_manual_required'))
        return true
      }
      host.checked = true
      host.checkStartedAt = Date.now()
      respond(success(request.id, snapshot()))
      return true
    case 'updater.download':
      if (host.downloadStartedAt === 0) {
        host.downloadStartedAt = Date.now()
      }
      respond(success(request.id, snapshot()))
      return true
    case 'updater.restartImpact':
      respond(
        success(request.id, {
          chats: [
            { sessionId: 'mock-chat-1', agent: 'claude', worktreeId: null, title: '周报 Bot' },
            { sessionId: 'mock-chat-2', agent: 'codex', worktreeId: null, title: '代码审查' }
          ],
          terminalPtyIds: ['mock-pty-1'],
          plainSshTerminals: []
        })
      )
      return true
    case 'updater.install': {
      if (!host.downloaded) {
        respond(error(request.id, 'internal_error', 'remote_update_not_downloaded'))
        return true
      }
      const fromVersion = host.appVersion
      const fromRuntime = host.runtimeId
      respond(
        success(request.id, {
          accepted: true,
          fromVersion,
          targetVersion: NEXT_VERSION,
          runtimeId: fromRuntime
        })
      )
      host.restartingUntil = Date.now() + RESTART_MS
      setTimeout(() => ws.close(1012, 'restarting for update'), 200)
      return true
    }
    default:
      return false
  }
}
