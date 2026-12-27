import { useEffect } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { emitPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import { MobileMediaPlayback } from '../media/MobileMediaPlayback'
import { MobileChatAttachmentRoute } from './MobileChatAttachmentRoute'

let change: (state: string) => void
let blur: () => void
let closed = false
vi.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, listener: typeof change) => {
      change = listener
      return { remove() {} }
    }
  }
}))
vi.mock('expo-router', () => ({
  useFocusEffect: (focus: () => () => void) =>
    useEffect(() => {
      blur = focus()
      return blur
    }, [focus])
}))
vi.mock('../../navigation/workspace-route-handoff', () => ({
  useWorkspaceRouteHandoff: () => ({
    back: () => {
      closed = true
    }
  })
}))
vi.mock('../../components/feedback/MobileStateView', () => ({}))
vi.mock('../preview/mobile-file-preview-styles', () => ({ filePreviewStylesSheet: {} }))
vi.mock('../../theme/themed-styles', () => ({ useThemedStyles: () => ({}) }))
vi.mock('./MobileChatAttachmentDocumentPreview', () => ({}))
vi.mock('./MobileChatAttachmentPreview', () => ({}))
vi.mock('./MobileChatAttachmentFilePreview', () => ({
  MobileChatAttachmentFilePreview: () => (
    <MobileMediaPlayback autoPlay uri="blob:clip" mimeType="video/mp4" title="clip" />
  )
}))

afterEach(() => vi.unstubAllGlobals())

it('keeps the attachment and position across interruptions, pausing only in background until manual resume', async () => {
  vi.stubGlobal('document', new EventTarget())
  const media = Object.assign(new EventTarget(), {
    tagName: 'VIDEO',
    paused: true,
    currentTime: 17,
    src: '',
    getAttribute() {
      return this.src
    },
    removeAttribute() {
      this.src = ''
    },
    load() {
      this.currentTime = 0
    },
    pause() {
      this.paused = true
    },
    async play() {
      this.paused = false
    }
  })
  let page: ReactTestRenderer
  await act(async () => {
    page = create(
      <MobileChatAttachmentRoute
        params={{ hostId: 'host', worktreeId: 'folder', absolutePath: '/clip.mp4' }}
      />,
      {
        createNodeMock: (element) => {
          if (element.type !== 'video') {
            return null
          }
          // On the JSX element, a render React throws away would play with nothing to stop it.
          expect(element.props).not.toHaveProperty('src')
          expect(element.props).not.toHaveProperty('autoPlay')
          return media
        }
      }
    )
  })
  act(() => {
    emitPageAppInactive()
    change('inactive')
  })
  expect(closed).toBe(false)
  expect(media.paused).toBe(false)
  act(() => change('background'))
  expect(media.paused).toBe(true)
  act(() => change('active'))
  expect(closed).toBe(false)
  expect(media).toMatchObject({ paused: true, currentTime: 17, src: 'blob:clip#t=0.001' })
  act(() => blur())
  expect(media.src).toBe('')
  act(() => page.unmount())
})
