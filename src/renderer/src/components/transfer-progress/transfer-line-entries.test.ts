// @vitest-environment happy-dom
import { act, createElement as el, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Toaster } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createFileDownloadToast } from '@/lib/files/download/file-download-progress-toast'
import type { UpdateStatus } from '#shared/updater/update-status-types'
import { BrowserPageDownloadList } from '../browser-pane/navigate/browser-page-download-list'
import { UpdateDownloadingContent } from '../maintenance/update-card/UpdateDownloadCardContent'
import { UpdateDownloadLine } from '../maintenance/update-card/UpdateDownloadLine'
import { ManagedRuntimeInstallRow } from '../managed-runtime/ManagedRuntimeInstallRow'
import { BotFileCardView } from '../native-chat/media/files/BotFileCard'
import { BunAotRuntimeDownloadDialog } from '../settings/advanced/BunAotRuntimeDownloadDialog'
import { RemoteServerAboutRow } from '../settings/updates/RemoteServerAboutRow'
import { VoiceSpeechModelRow } from '../settings/voice/VoiceSpeechModelRow'

const MB = 1024 * 1024
const TOTAL = 140 * MB
const none = (): void => {}

let root: Root

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 2 MB a second for five seconds, from a tenth of the file already here. */
function download(show: (bytes: number) => void): void {
  for (let second = 0; second <= 5; second += 1) {
    act(() => show((14 + second * 2) * MB))
    act(() => vi.advanceTimersByTime(1000))
  }
}

const update = (bytes: number): Extract<UpdateStatus, { state: 'downloading' }> => ({
  state: 'downloading',
  version: '9.9.9',
  percent: Math.floor((bytes * 100) / TOTAL),
  transferred: bytes,
  total: TOTAL
})

const entries: Record<string, (bytes: number) => ReactElement> = {
  'chat file card': (bytes) =>
    el(BotFileCardView, {
      path: '/files/demo.apk',
      name: 'demo.apk',
      state: { status: 'running', bytes, total: TOTAL },
      meta: '',
      onOpen: none,
      tool: null
    }),
  'browser download row': (bytes) =>
    el(BrowserPageDownloadList, {
      visibleDownloads: [
        {
          browserPageId: 'page',
          downloadId: 'download',
          origin: 'example.com',
          filename: 'demo.zip',
          mimeType: null,
          totalBytes: TOTAL,
          receivedBytes: bytes,
          status: 'downloading',
          savePath: null,
          error: null,
          progressState: 'progressing',
          completedAt: null
        }
      ],
      onOpenDownloadedFile: none,
      onShowDownloadedFile: none,
      onDismissDownload: none
    }),
  'app update card': (bytes) =>
    el(UpdateDownloadingContent, {
      status: update(bytes),
      changelog: null,
      prefersReducedMotion: false,
      mediaFailed: false,
      mediaLoaded: false,
      onMediaError: none,
      onMediaLoad: none,
      onCollapse: none,
      showReleaseNotes: false
    }),
  'server update row': (bytes) =>
    el(RemoteServerAboutRow, {
      entry: {
        environmentId: 'server',
        name: 'Server',
        phase: 'downloading',
        currentVersion: '9.9.8',
        targetVersion: '9.9.9',
        progress: update(bytes).percent,
        download: update(bytes),
        runtimeId: null,
        liveTabCount: 0,
        liveLeafCount: 0,
        support: null,
        error: null
      },
      armed: false,
      disabled: false,
      onArm: none,
      onDisarm: none,
      onConfirm: none
    }),
  'agent install row': (bytes) =>
    el(ManagedRuntimeInstallRow, {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row reads only the fields given here.
      observation: {
        kind: 'active',
        removable: false,
        subject: { agent: 'claude', target: { kind: 'local' } },
        snapshot: {
          kind: 'known',
          state: {
            available: true,
            source: 'none',
            installedVersion: null,
            installedCurrent: false,
            version: '1.0.0',
            damaged: false,
            operation: {
              id: 'install',
              kind: 'install',
              phase: 'downloading',
              downloadedBytes: bytes,
              totalBytes: TOTAL,
              error: null
            }
          }
        }
      } as never,
      agentLabel: 'Claude',
      children: (line: ReactNode) => line
    }),
  'bun runtime dialog': (bytes) =>
    el(BunAotRuntimeDownloadDialog, {
      open: true,
      mode: 'enable',
      status: {
        state: 'downloading',
        activeInSession: false,
        supported: true,
        downloadedBytes: bytes,
        totalBytes: TOTAL,
        error: null,
        binaryPath: null,
        stalledSeconds: 0
      },
      killSwitched: false,
      isBusy: true,
      relaunching: false,
      onOpenChange: none,
      onCancelDownload: none,
      onRetryDownload: none,
      onRelaunch: none
    }),
  'speech model row': (bytes) =>
    el(VoiceSpeechModelRow, {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row reads only the fields given here.
      row: {
        manifest: {
          id: 'demo',
          label: 'Demo',
          type: 'transducer',
          provider: 'local',
          language: 'multilingual',
          languages: ['en'],
          sizeBytes: TOTAL,
          sampleRate: 16000,
          streaming: false
        },
        state: { id: 'demo', status: 'downloading', progress: bytes / TOTAL },
        quality: { kind: 'unsupported' }
      } as never,
      active: false,
      recommended: false,
      setUpPending: false,
      deletePending: false,
      onUse: none,
      onDownload: none,
      onCancelDownload: none,
      onDelete: none,
      onSetUpCloud: none,
      onSetUp: none
    })
}

it.each(Object.entries(entries))('%s shows speed and time left', (_name, entry) => {
  download((bytes) => root.render(el(TooltipProvider, null, entry(bytes))))
  expect(document.body.textContent).toContain('2.0 MB/s · 58 s left')
})

it('a file fetched from another computer shows them in a toast, which leaves with it', () => {
  act(() => root.render(el(Toaster)))
  const progress = createFileDownloadToast('demo.zip', () => Date.now())
  download((bytes) => progress.progress(bytes, TOTAL))
  expect(document.body.textContent).toContain('2.0 MB/s · 58 s left')
  act(() => progress.end())
  act(() => vi.advanceTimersByTime(1000))
  act(() => vi.advanceTimersByTime(1000))
  expect(document.body.textContent).not.toContain('left')
})

it('a file that arrives at once never flashes a toast', () => {
  act(() => root.render(el(Toaster)))
  const progress = createFileDownloadToast('demo.txt', () => Date.now())
  act(() => {
    vi.advanceTimersByTime(100)
    progress.progress(900, 900)
    progress.end()
    vi.advanceTimersByTime(1000)
  })
  expect(document.body.textContent).not.toContain('demo.txt')
})

it('a host too old to count bytes leaves the percent alone', () => {
  act(() => root.render(el(UpdateDownloadLine, { download: {}, percent: 42 })))
  expect(document.body.textContent).toBe('42%')
})

it('stops its clock when a download stays silent, and measures again when it resumes', () => {
  const line = (bytes: number): void =>
    root.render(el(UpdateDownloadLine, { download: update(bytes), percent: 10 }))
  download(line)
  act(() => vi.advanceTimersByTime(30_000))
  expect(document.body.textContent).toContain('0 KB/s')
  expect(document.body.textContent).not.toContain('left')
  expect(vi.getTimerCount()).toBe(0)
  for (let second = 0; second <= 5; second += 1) {
    act(() => line((26 + second * 2) * MB))
    act(() => vi.advanceTimersByTime(1000))
  }
  expect(document.body.textContent).toContain('2.0 MB/s · 52 s left')
})
