import { toast } from 'sonner'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { stubScreenshotBridge } from '../../../../component-fixtures/screenshot-bridge-stub'
import { Toaster } from '@/components/ui/sonner'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { showScreenshotNotice } from '@/lib/screenshot/screenshot-notice'
import type { UiLanguage } from '#shared/i18n/ui-language'
import type { SessionOptionDescriptor } from '#shared/native-chat/input/native-chat-session-options'
import type { ScreenshotNotice } from '#shared/screenshot/screenshot-contract'
import { NativeChatComposerActions } from './NativeChatComposerActions'

const noop = (): void => {}
const paint = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

const select = (
  id: string,
  category: 'mode' | 'model',
  value: string,
  label: string
): SessionOptionDescriptor => ({
  id,
  label: id,
  category,
  transport: 'agent-session',
  valueSource: 'applied',
  settable: true,
  kind: { type: 'select', currentValue: value, choices: [{ value, label }] }
})
const snapshot = [
  select('permissionMode', 'mode', 'auto', 'Approve for me'),
  select('model', 'model', 'opus', 'Opus 5.5')
]
const surface = {
  getSnapshot: () => snapshot,
  subscribe: () => noop,
  setOption: async () => ({ snapshot }),
  invokeAction: async () => ({ snapshot })
}

function scene({
  language = 'zh',
  width = 720,
  noticeWidth = 1240,
  hover = false,
  notice
}: {
  language?: UiLanguage
  width?: number
  noticeWidth?: number
  hover?: boolean
  notice?: ScreenshotNotice
}) {
  return defineFixture({
    // The transform centres toasts on this box instead of the page.
    width: notice ? noticeWidth : width,
    setup: () => stubScreenshotBridge(),
    render: () => (
      <div className={notice ? 'transform-gpu pt-32' : 'pt-10'}>
        <div
          data-composer-field
          className="native-chat-appearance rounded-xl border border-chat-composer-border bg-chat-composer-surface p-1.5"
        >
          <NativeChatComposerActions
            attachDisabled={false}
            draftScopeKey="fixture:screenshot"
            dictationDisabled={false}
            sendDisabled={false}
            isWorking={false}
            isDictating={false}
            isDictationHoldMode={false}
            onAttach={noop}
            onDictationToggle={noop}
            onDictationHoldStart={noop}
            onDictationHoldEnd={noop}
            onSend={noop}
            sessionOptionsSurface={surface}
            sessionOptionsSnapshot={snapshot}
            agent="claude"
          />
        </div>
        {notice ? <Toaster position="top-center" /> : null}
      </div>
    ),
    interact: async (frame) => {
      await setRendererUiLanguage(language)
      await paint()
      if (hover) {
        frame
          .querySelector('[data-composer-control="screenshot"] button')
          ?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
        await new Promise((resolve) => setTimeout(resolve, 900))
      }
      if (notice) {
        toast.dismiss()
        showScreenshotNotice(notice)
        await new Promise((resolve) => setTimeout(resolve, 600))
      }
    }
  })
}

export const zh = scene({})
export const en = scene({ language: 'en' })
export const zhHover = scene({ hover: true })
export const enHover = scene({ language: 'en', hover: true })
export const zhNarrow = scene({ width: 320 })
export const enNarrow = scene({ language: 'en', width: 320 })
export const zhNarrowest = scene({ width: 230 })
export const zhPermission = scene({ notice: 'permission-needed' })
export const enPermission = scene({ language: 'en', notice: 'permission-needed' })
export const zhCopied = scene({ notice: 'copied' })
export const zhCopyFailed = scene({ notice: 'copy-failed' })
export const enCopyFailed = scene({ language: 'en', notice: 'copy-failed' })
export const deCopyFailedNarrow = scene({
  language: 'de',
  notice: 'copy-failed',
  noticeWidth: 460
})
export const zhWayland = scene({ notice: 'unsupported' })
