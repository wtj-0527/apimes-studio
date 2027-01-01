import { createElement as el, type ReactElement, type ReactNode } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ModelDownloadLine } from '../../dictation/setup/ModelDownloadLine'
import { attachmentDownload, type DownloadState } from '../../files/attachments/attachment-download'
import { useFileProgress } from '../../files/attachments/use-file-progress'
import { MobileMediaDownloadProgress } from '../../files/media/MobileMediaDownloadProgress'
import { MobileFilePreviewShareStatus } from '../../files/preview/MobileFilePreviewShareStatus'
import { UpdateDownloadLine } from '../../host-screen/identity/updates/UpdateDownloadLine'
import { activateMobileUiLocale } from '../../i18n/mobile-i18n'
import { ShellWaitingFrame } from '../../mobile-web-shell/presentation/ShellWaitingFrame'
import type { FileSharer } from '../../platform/file-sharing/file-sharer-contract'
import { MobileChatFileNameLines } from '../../session/native-chat/transcript/message-content/MobileChatFileCardParts'
import { TransferLine } from './TransferLine'

vi.mock('expo-localization', () => ({ getLocales: () => [], useLocales: () => [] }))
vi.mock('react-native', () => {
  const host =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      el(name, props, children)
  return {
    ActivityIndicator: host('ActivityIndicator'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    View: host('View'),
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
    Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default },
    Animated: { View: host('Animated.View'), Value: class {} },
    Easing: {},
    useColorScheme: () => 'dark',
    Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove: () => {} }) }
  }
})
vi.mock('../feedback/MobileStateView', () => ({ MobileStateButton: () => null }))

const MB = 1024 * 1024
const TOTAL = 140 * MB

let renderer: ReactTestRenderer | null = null

beforeEach(async () => {
  await activateMobileUiLocale('zh')
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function show(element: ReactElement): void {
  act(() => {
    if (renderer) {
      renderer.update(element)
    } else {
      renderer = create(element)
    }
  })
}

const entries: Record<string, (bytes: number) => ReactElement> = {
  'chat file card': (bytes) =>
    el(MobileChatFileNameLines, {
      controls: {
        name: 'demo.apk',
        news: null,
        failed: false,
        openNote: null,
        transfer: { bytes, total: TOTAL }
      },
      fallback: '140 MB'
    }),
  'file preview': (bytes) =>
    el(MobileMediaDownloadProgress, { bytes, total: TOTAL, loadingLabel: '' }),
  'share from a preview': (bytes) =>
    el(MobileFilePreviewShareStatus, {
      busy: true,
      progress: { bytes, total: TOTAL },
      failure: null,
      cancel: () => {},
      onPress: () => {},
      savingVideo: false,
      retrySaveVideo: null
    }),
  'computer update': (bytes) =>
    el(UpdateDownloadLine, { download: { transferred: bytes, total: TOTAL }, percent: 1 }),
  'speech model on the computer': (bytes) =>
    el(ModelDownloadLine, {
      model: {
        id: 'demo',
        label: 'Demo',
        provider: 'local',
        status: 'downloading',
        sizeBytes: TOTAL,
        progress: bytes / TOTAL
      }
    }),
  'page bundle': (bytes) =>
    el(ShellWaitingFrame, {
      label: '',
      caption: el(TransferLine, { bytes, total: TOTAL, align: 'center' })
    })
}

it.each(Object.entries(entries))('%s shows speed and time left', (_name, entry) => {
  for (let second = 0; second <= 5; second += 1) {
    show(entry((14 + second * 2) * MB))
    act(() => {
      vi.advanceTimersByTime(1000)
    })
  }
  expect(JSON.stringify(renderer?.toJSON())).toContain('2.0 MB/秒 · 剩 58 秒')
})

it('asks the phone app how a save is going, and stops with it', async () => {
  let bytes = 0
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only progress() is asked here.
  const sharer = {
    progress: async () => ({ bytes: (bytes += MB), total: TOTAL })
  } as unknown as FileSharer
  function Save({ active }: { active: boolean }): ReactElement | null {
    const progress = useFileProgress(sharer, active, '/files/demo.zip')
    return progress ? el(TransferLine, { bytes: progress.bytes, total: progress.total }) : null
  }
  show(el(Save, { active: true }))
  for (let tick = 0; tick < 20; tick += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
  }
  expect(JSON.stringify(renderer?.toJSON())).toContain('2.0 MB/秒 · 剩')
  show(el(Save, { active: false }))
  expect(renderer?.toJSON()).toBeNull()
})

it('publishes the bytes the phone app reports for a card', async () => {
  const states: DownloadState[] = []
  const job = attachmentDownload(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a save calls only these three.
    {
      share: () => new Promise<void>(() => {}),
      progress: async () => ({ bytes: 14 * MB, total: TOTAL, state: 'running' as const }),
      cancel: () => {}
    } as unknown as FileSharer,
    '/files/demo.zip',
    (state) => states.push(state)
  )
  void job.start()
  await vi.advanceTimersByTimeAsync(500)
  job.detach()
  expect(states.at(-1)).toEqual({
    status: 'running',
    phase: 'running',
    progress: { bytes: 14 * MB, total: TOTAL, percent: 10 }
  })
})
