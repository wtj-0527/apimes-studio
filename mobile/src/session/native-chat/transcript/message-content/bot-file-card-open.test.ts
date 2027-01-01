import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import { MobileNativeChatOpenFileContext } from '../../links/mobile-native-chat-open-file-context'
import { MobileDocumentPreview } from '../../../../files/media/MobileDocumentPreview'
import { createMobileFilePreviewHref } from '../../../../files/preview/mobile-file-preview-route'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { MobileBotCardHostContext, type MobileBotCardHost } from '../bot-cards/mobile-bot-card-host'
import { MobileBotFileCard } from './MobileBotFileCard'

const phone = vi.hoisted(() => {
  const openedOutside: unknown[] = []
  return {
    saved: true,
    openedOutside,
    pdfInApp: false,
    pdfRefused: false,
    shared: 0
  }
})
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Platform: { OS: 'android' },
  Pressable: 'Pressable',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View'
}))
vi.mock('../../../../components/icons/app-icons', () => ({
  Download: 'Icon',
  Ellipsis: 'Icon',
  ExternalLink: 'Icon',
  History: 'Icon',
  Play: 'Icon',
  RotateCw: 'Icon',
  Share: 'Icon',
  X: 'Icon'
}))
vi.mock('../../../../files/attachments/mobile-file-type-icon', () => ({
  mobileFileTypeIcon: () => 'Icon'
}))
vi.mock('../../../../host-update-notice/HostUpdateNotice', () => ({ HostUpdateNotice: 'Notice' }))
vi.mock('../../../../components/feedback/MobileStateView', () => ({
  MobileLoadErrorState: 'MobileLoadErrorState',
  MobileStateButton: 'MobileStateButton'
}))
vi.mock('./MobileInlineVideo', () => ({ MobileInlineVideo: 'MobileInlineVideo' }))
vi.mock('./MobileInlineAudio', () => ({ MobileInlineAudio: 'MobileInlineAudio' }))
vi.mock('../messages/MobileNativeChatUserMessageMarks', async () => ({
  MobileChatViewerAccountContext: (await import('react')).createContext(null)
}))
vi.mock('./MobileChatFileSheets', () => ({ MobileChatFileSheets: 'MobileChatFileSheets' }))
vi.mock('../../../../theme/themed-styles', () => ({
  themedStyleSheet: () => ({}),
  useThemedStyles: () => ({})
}))
vi.mock('../../../../theme/use-mobile-color-scheme', () => ({ useMobileColors: () => ({}) }))
vi.mock('../../../../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string) => fallback,
  useMobileUiLocale: () => 'en'
}))
const sharer = {
  share: async () => {
    phone.shared += 1
  },
  progress: async () => undefined,
  cancel: () => {},
  status: async () => (phone.saved ? { state: 'done', bytes: 0, total: 0 } : undefined),
  open: async (file: unknown) => {
    phone.openedOutside.push(file)
  }
}
vi.mock('../../../../platform/file-sharing/file-sharer', () => ({ useFileSharer: () => sharer }))

vi.mock('expo-router', () => ({
  useFocusEffect: () => {},
  useNavigation: () => ({ isFocused: () => true, canGoBack: () => true })
}))
vi.mock('../../../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive', () => ({
  onPageAppInactive: () => () => {}
}))
const viewed: unknown[] = []
const opener = {
  showsInApp: async () => phone.pdfInApp,
  asksElsewhere: true,
  closed: async () => false,
  cancel: () => {},
  open: async (file: unknown) => {
    if (phone.pdfRefused) {
      throw new Error('This PDF is damaged or incomplete.')
    }
    viewed.push(file)
  }
}
vi.mock('../../../../platform/document-viewing/document-opener', () => ({
  useDocumentOpener: () => opener
}))

const stored = (name: string) =>
  `/data/agent-session-attachments/11111111-1111-4111-8111-111111111111/${name}`

/** Taps the card; says where it went. */
async function tap(name: string, saved: boolean) {
  phone.saved = saved
  phone.openedOutside = []
  const path = stored(name)
  const previewed: string[] = []
  let page = create(createElement('View'))
  await act(async () => {
    page = create(
      createElement(
        MobileNativeChatOpenFileContext.Provider,
        { value: (file: string) => void previewed.push(file) },
        createElement(MobileBotFileCard, { path })
      )
    )
  })
  const card = page.root.findByProps({ testID: 'bot-file-open' })
  const went = async () => {
    previewed.length = 0
    phone.openedOutside.length = 0
    viewed.length = 0
    await act(async () => card.props.onPress?.())
    if (viewed.length) {
      return 'viewer'
    }
    return previewed[0] === path ? 'preview' : phone.openedOutside.length ? 'other app' : null
  }
  const result = await went()
  act(() => page.unmount())
  return result
}

it('opens a file this app can show in this app, before and after it is saved', async () => {
  expect(await tap('notes.md', false)).toBe('preview')
  expect(await tap('notes.md', true)).toBe('preview')
  expect(await tap('app.ts', true)).toBe('preview')
  expect(await tap('scan.bmp', true)).toBe('preview')
  // Only another app shows these on Android, and an APK only its folder.
  expect(await tap('paper.pdf', true)).toBe('other app')
  expect(await tap('report.docx', true)).toBe('other app')
  expect(await tap('files.zip', true)).toBe('other app')
  expect(await tap('app.apk', true)).toBe('other app')
})

it('plays a recording or video on its card, which has nothing to open', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the card only watches the connection and asks for the file's size, which it never gets.
  const client = {
    getState: () => 'disconnected',
    onStateChange: () => () => {},
    sendRequest: async () => ({ ok: false })
  } as unknown as RpcClient
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a file card reads nothing but the client.
  const host = { client } as MobileBotCardHost
  const drawn = async (name: string) => {
    let page = create(createElement('View'))
    await act(async () => {
      page = create(
        createElement(
          MobileBotCardHostContext.Provider,
          { value: host },
          createElement(MobileBotFileCard, { path: stored(name) })
        )
      )
    })
    const has = (type: string) => page.root.findAll((node) => String(node.type) === type).length > 0
    const shown = has('MobileInlineAudio') ? 'audio' : has('MobileInlineVideo') ? 'video' : 'file'
    act(() => page.unmount())
    return shown
  }
  for (const name of ['测试录音.mp3', 'voice.m4a', 'voice.aac', 'voice.wav', 'VOICE.MP3']) {
    expect([name, await drawn(name)]).toEqual([name, 'audio'])
  }
  expect(await drawn('film.mp4')).toBe('video')
  expect(await drawn('notes.md')).toBe('file')
})

it('opens a file that was never saved in one tap', async () => {
  expect(await tap('report.docx', false)).toBe('viewer')
  phone.shared = 0
  expect(await tap('bundle.zip', false)).toBe('other app')
  expect(phone.shared).toBe(1)
  expect(await tap('setup.apk', false)).toBe(null)
})

it('opens a PDF in the viewer where the phone app has one, and its reason page when that fails', async () => {
  phone.pdfInApp = true
  expect(await tap('paper.pdf', false)).toBe('viewer')
  expect(await tap('paper.pdf', true)).toBe('viewer')
  phone.pdfRefused = true
  expect(await tap('paper.pdf', true)).toBe('preview')
  phone.pdfRefused = false
  phone.pdfInApp = false
})

// A viewer over a page restored after a reload would cover whatever the user is doing.
it('opens a linked document once for its tap, and never on a page restored later', async () => {
  const visit = async () => {
    viewed.length = 0
    let left = 0
    let page = create(createElement('View'))
    await act(async () => {
      page = create(
        createElement(MobileDocumentPreview, {
          media: { worktreeId: 'w1', relativePath: 'docs/plan.docx' },
          kind: 'office',
          leave: () => {
            left += 1
          }
        })
      )
    })
    act(() => page.unmount())
    return { opened: viewed.length, left }
  }
  createMobileFilePreviewHref({ hostId: 'h1', worktreeId: 'w1', relativePath: 'docs/plan.docx' })
  expect(await visit()).toEqual({ opened: 1, left: 1 })
  expect(await visit()).toEqual({ opened: 0, left: 0 })
})
