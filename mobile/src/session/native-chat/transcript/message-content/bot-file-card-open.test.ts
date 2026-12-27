import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import { FileShareRefusedError } from '../../../../platform/file-sharing/file-sharer-contract'
import { MobileNativeChatOpenFileContext } from '../../links/mobile-native-chat-open-file-context'
import { MobileBotFileCard } from './MobileBotFileCard'

const phone = vi.hoisted(() => {
  const openedOutside: unknown[] = []
  return { saved: true, missing: false, openedOutside }
})
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Pressable: 'Pressable',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View'
}))
vi.mock('../../../../components/icons/app-icons', () => ({
  Download: 'Icon',
  FolderOpen: 'Icon',
  Play: 'Icon',
  RotateCw: 'Icon',
  X: 'Icon'
}))
vi.mock('../../../../files/attachments/mobile-file-type-icon', () => ({
  mobileFileTypeIcon: () => 'Icon'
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
  status: async () => (phone.saved ? { state: 'done', bytes: 0, total: 0 } : undefined),
  open: async (file: unknown) => {
    if (phone.missing) {
      throw new FileShareRefusedError('Download it again to open it', true)
    }
    phone.openedOutside.push(file)
  }
}
vi.mock('../../../../platform/file-sharing/file-sharer', () => ({ useFileSharer: () => sharer }))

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
    await act(async () => button?.props.onPress?.())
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
  expect(await tap('paper.pdf', true)).toEqual({ card: 'preview', open: 'other app' })
  expect(await tap('files.zip', true)).toEqual({ card: 'other app', open: 'other app' })
  expect(await tap('app.apk', true)).toEqual({ card: 'other app', open: 'no button' })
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
