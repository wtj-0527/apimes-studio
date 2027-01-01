import { useEffect, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { setRendererUiLanguage, translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { BotFileCardView } from './BotFileCard'
import type { BotFileDownloadState } from './bot-file-download-store'
import type { ChatFileCardMenu } from './chat-file-card-menu'
import { chatFileCardMeta } from './chat-file-card-words'
import { ChatFileCardTool, ChatFileMenuItems } from './ChatFileMoreMenu'
import { NativeChatInlineAudio } from './NativeChatInlineAudio'
import { NativeChatInlineVideo } from './NativeChatInlineVideo'
import type { ChatFileEdit } from '#shared/chat-files/chat-file-edit'

const STORE = '/tmp/apimes-agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
const LONG = '2027 年第一季度新品发布会现场素材与嘉宾名单最终确认版（含修改意见）'
const MIB = 1024 * 1024
const REMOTE = { kind: 'environment', environmentId: 'office' } as const

const chinese = (): Promise<void> => setRendererUiLanguage('zh')
const english = (): Promise<void> => setRendererUiLanguage('en')
const IDLE: BotFileDownloadState = { status: 'idle' }

const menu: ChatFileCardMenu = {
  download: () => {},
  openSaved: null,
  saveAs: () => {},
  showFolder: null,
  openWith: () => ({
    openWith: { editors: [], builtIn: true, builtInEdits: true, frameUnavailable: undefined },
    pick: () => {}
  }),
  versions: () => {}
}

const pageMenu: ChatFileCardMenu = {
  ...menu,
  versions: null,
  browsers: () => [
    {
      id: 'orca-browser',
      label: translate(
        'components.native-chat.textAttachmentPreview.openInOrcaBrowser',
        'Open in Orca browser'
      ),
      onSelect: () => {}
    },
    {
      id: 'system-browser',
      label: translate(
        'components.native-chat.textAttachmentPreview.openInSystemBrowser',
        'Open in system browser'
      ),
      onSelect: () => {}
    }
  ]
}

const editAt = (name: string, by: ChatFileEdit['by']): ChatFileEdit => ({
  path: `${STORE}/${name}`,
  name,
  revision: 2,
  at: new Date().setHours(14, 32),
  by
})

type Shown = {
  name: string
  size: number | null
  state?: BotFileDownloadState
  edit?: ChatFileEdit
}

const cards: Shown[] = [
  { name: '活动合同.pdf', size: 1.2 * MIB },
  { name: `${LONG}.docx`, size: 860_000 },
  { name: '发布清单.md', size: 900, edit: editAt('发布清单.md', { by: 'host' }) },
  {
    name: '预算.csv',
    size: 900,
    edit: editAt('预算.csv', { by: 'device', deviceId: 'd2', account: 'Mina', accountId: 'u2' })
  },
  {
    name: '活动合同-终稿.pdf',
    size: 36 * MIB,
    state: { status: 'running', bytes: 15.2 * MIB, total: 36 * MIB, speed: 8.4 * MIB }
  },
  {
    name: `${LONG}.pdf`,
    size: 1.4 * MIB,
    state: {
      status: 'failed',
      reason: "Couldn't download. Retry when connected.",
      detail: 'Unable to read this attachment on its host.'
    }
  },
  {
    name: 'survey.zip',
    size: 777_000,
    state: { status: 'done', savedPath: '/Users/demo/Downloads/survey.zip' }
  },
  { name: 'notes', size: null }
]

function Tool({
  name,
  state,
  over
}: {
  name: string
  state: BotFileDownloadState
  over?: boolean
}) {
  return (
    <ChatFileCardTool
      variant={over ? 'media-tool' : undefined}
      state={state}
      name={name}
      menu={menu}
      onRetry={() => {}}
      onCancel={() => {}}
    />
  )
}

function Card({ name, size, state = IDLE, edit }: Shown): React.JSX.Element {
  const t = useTranslate()
  const failed: BotFileDownloadState =
    state.status === 'failed'
      ? {
          ...state,
          reason: t(
            'components.native-chat.botFile.failed',
            "Couldn't download. Retry when connected."
          )
        }
      : state
  return (
    <BotFileCardView
      path={`${STORE}/${name}`}
      name={name}
      state={state}
      meta={chatFileCardMeta({ state: failed, size, name, edit, words: { t, viewer: 'u1' } })}
      onOpen={() => {}}
      tool={<Tool name={name} state={state} />}
    />
  )
}

function Chat({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div
      className="native-chat-appearance flex flex-col gap-2 bg-chat-canvas p-3"
      style={nativeChatAppearanceStyle({})}
    >
      {children}
    </div>
  )
}

const Cards = (): React.JSX.Element => (
  <Chat>
    {cards.map((card) => (
      <Card key={card.name} {...card} />
    ))}
  </Chat>
)

// Every state at chat width, and in a narrow column where the stem truncates before the extension.
export const states = defineFixture({ width: 420, interact: chinese, render: () => <Cards /> })
export const statesEnglish = defineFixture({
  width: 420,
  interact: english,
  render: () => <Cards />
})
export const narrow = defineFixture({ width: 240, interact: chinese, render: () => <Cards /> })
export const narrowEnglish = defineFixture({
  width: 240,
  interact: english,
  render: () => <Cards />
})

/** A tone and a drawn clip, made here so no real recording is needed. */
function useDemoMedia(): { audio: string | null } {
  const [audio, setAudio] = useState<string | null>(null)
  useEffect(() => {
    const seconds = 195
    const rate = 8000
    const bytes = new DataView(new ArrayBuffer(44 + seconds * rate))
    const word = (at: number, text: string): void =>
      [...text].forEach((char, index) => bytes.setUint8(at + index, char.charCodeAt(0)))
    word(0, 'RIFF')
    bytes.setUint32(4, 36 + seconds * rate, true)
    word(8, 'WAVEfmt ')
    bytes.setUint32(16, 16, true)
    bytes.setUint16(20, 1, true)
    bytes.setUint16(22, 1, true)
    bytes.setUint32(24, rate, true)
    bytes.setUint32(28, rate, true)
    bytes.setUint16(32, 1, true)
    bytes.setUint16(34, 8, true)
    word(36, 'data')
    bytes.setUint32(40, seconds * rate, true)
    const url = URL.createObjectURL(new Blob([bytes.buffer], { type: 'audio/wav' }))
    setAudio(url)
    return () => URL.revokeObjectURL(url)
  }, [])
  return { audio }
}

function Players(): React.JSX.Element {
  const { audio } = useDemoMedia()
  const local = { kind: 'local' } as const
  return (
    <Chat>
      <NativeChatInlineVideo
        path={`${STORE}/factory.webm`}
        target={REMOTE}
        name="工厂参观.webm"
        revision={0}
        visible
        caption="268 MB"
        failed={false}
        onProblem={() => {}}
        action={<Tool over name="工厂参观.webm" state={IDLE} />}
      />
      {audio ? (
        <NativeChatInlineAudio
          path={audio}
          target={local}
          name={`${LONG}.m4a`}
          visible
          meta="5.6 MB"
          size="5.6 MB"
          failed={false}
          onProblem={() => {}}
          action={<Tool name="long" state={IDLE} />}
        />
      ) : null}
      <NativeChatInlineAudio
        path={`${STORE}/meeting.mp3`}
        target={REMOTE}
        name="会议录音.mp3"
        visible
        meta="42 MB"
        size="42 MB"
        failed={false}
        onProblem={() => {}}
        action={<Tool name="会议录音.mp3" state={IDLE} />}
      />
    </Chat>
  )
}

// The main process that streams a file isn't here: the recording's own URL stands in for its path.
const streams = (): void => {
  Object.assign(window.api.fs, {
    readFile: async ({ filePath }: { filePath: string }) => ({ mediaUrl: filePath })
  })
}
export const players = defineFixture({
  width: 460,
  setup: streams,
  interact: chinese,
  render: () => <Players />
})
export const playersNarrow = defineFixture({
  width: 260,
  setup: streams,
  interact: english,
  render: () => <Players />
})

export const more = defineFixture({
  width: 420,
  interact: chinese,
  render: () => (
    <div style={{ height: 260 }}>
      <Chat>
        <Card {...cards[2]!} />
      </Chat>
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger className="ml-24 size-1" />
        <DropdownMenuContent align="start" className="w-56">
          <ChatFileMenuItems menu={menu} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})

/** A page also opens in a browser, which a right-click lists with its link. */
export const morePage = defineFixture({
  width: 420,
  interact: chinese,
  render: () => (
    <div style={{ height: 260 }}>
      <Chat>
        <Card name="手机稿 秋季.html" size={96_800} />
      </Chat>
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger className="ml-24 size-1" />
        <DropdownMenuContent align="start" className="w-56">
          <ChatFileMenuItems menu={pageMenu} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})
