import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import { FileShareRefusedError } from '../../../../platform/file-sharing/file-sharer-contract'
import { MobileNativeChatOpenFileContext } from '../../links/mobile-native-chat-open-file-context'
import { MobileDocumentPreview } from '../../../../files/media/MobileDocumentPreview'
import { createMobileFilePreviewHref } from '../../../../files/preview/mobile-file-preview-route'
import { MobileBotFileCard } from './MobileBotFileCard'

const phone = vi.hoisted(() => {
  const openedOutside: unknown[] = []
  return {
    saved: true,
    missing: false,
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
  Eye: 'Icon',
  FolderOpen: 'Icon',
  Play: 'Icon',
  RotateCw: 'Icon',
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
    if (phone.missing) {
      throw new FileShareRefusedError('Download it again to open it', true)
    }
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

/** Taps the card, then its Open; says where each went. */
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
  const [card] = page.root.findAll((node) => String(node.type) === 'Pressable')
  const open = page.root.findAll(
    (node) => String(node.type) === 'Pressable' && node.props.testID === 'bot-file-open'
  )[0]
  const went = async (button: typeof open) => {
    previewed.length = 0
    phone.openedOutside.length = 0
    viewed.length = 0
    await act(async () => button?.props.onPress?.())
    if (viewed.length) {
      return 'viewer'
    }
    return previewed[0] === path ? 'preview' : phone.openedOutside.length ? 'other app' : null
  }
  const result = { card: await went(card), open: open ? await went(open) : 'no button' }
  act(() => page.unmount())
  return result
}

it('opens a file this app can show in this app, before and after it is saved', async () => {
  expect(await tap('notes.md', false)).toEqual({ card: 'preview', open: 'preview' })
  expect(await tap('notes.md', true)).toEqual({ card: 'preview', open: 'preview' })
  expect(await tap('app.ts', true)).toEqual({ card: 'preview', open: 'preview' })
  expect(await tap('scan.bmp', true)).toEqual({ card: 'preview', open: 'preview' })
  // Only another app shows these on Android, and an APK only its folder.
  expect(await tap('paper.pdf', true)).toEqual({ card: 'other app', open: 'other app' })
  expect(await tap('report.docx', true)).toEqual({ card: 'other app', open: 'other app' })
  expect(await tap('files.zip', true)).toEqual({ card: 'other app', open: 'other app' })
  expect(await tap('app.apk', true)).toEqual({ card: 'other app', open: 'no button' })
})

it('opens a file that was never saved in one tap', async () => {
  expect(await tap('report.docx', false)).toEqual({ card: 'viewer', open: 'viewer' })
  phone.shared = 0
  expect(await tap('bundle.zip', false)).toEqual({ card: 'other app', open: 'other app' })
  expect(phone.shared).toBe(1)
  expect(await tap('setup.apk', false)).toMatchObject({ open: 'no button' })
})

it('opens a PDF in the viewer where the phone app has one, and its reason page when that fails', async () => {
  phone.pdfInApp = true
  expect(await tap('paper.pdf', false)).toEqual({ card: 'viewer', open: 'viewer' })
  expect(await tap('paper.pdf', true)).toEqual({ card: 'viewer', open: 'viewer' })
  phone.pdfRefused = true
  expect(await tap('paper.pdf', true)).toEqual({ card: 'preview', open: 'preview' })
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

it('offers a saved file that was moved or deleted as a download again', async () => {
  phone.saved = true
  phone.missing = true
  let page = create(createElement('View'))
  await act(async () => {
    page = create(createElement(MobileBotFileCard, { path: stored('gone.zip') }))
  })
  const action = () => page.root.findByProps({ testID: 'bot-file-action' })
  expect(action().props.accessibilityLabel).toBe('Open folder: gone.zip')
  await act(async () => action().props.onPress())
  expect(action().props.accessibilityLabel).toBe('Retry download: gone.zip')
  expect(JSON.stringify(page.toJSON())).toContain('Download it again to open it')
  act(() => page.unmount())
  phone.missing = false
})
