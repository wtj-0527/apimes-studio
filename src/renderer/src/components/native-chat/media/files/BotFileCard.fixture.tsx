import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { BotFileCardView } from './BotFileCard'
import type { BotFileDownloadState } from './bot-file-download-store'

const STORE = '/tmp/apimes-agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
const MIB = 1024 * 1024

const cards: { path: string; size: number | null; state: BotFileDownloadState }[] = [
  { path: `${STORE}/weekly-report.zip`, size: 36 * MIB, state: { status: 'idle' } },
  {
    path: `${STORE}/2026-Q4-desktop-and-mobile-performance-survey-results-final-v3.pdf`,
    size: 245_000,
    state: { status: 'running', bytes: 15.2 * MIB, total: 36 * MIB, speed: 8.4 * MIB }
  },
  {
    path: `${STORE}/metrics.csv`,
    size: 12,
    state: { status: 'done', savedPath: '/Users/demo/Client visits/metrics.csv' }
  },
  {
    path: `${STORE}/design-review.png`,
    size: 1.4 * MIB,
    state: {
      status: 'failed',
      reason: "Couldn't download. Retry when connected.",
      detail: 'Unable to read this attachment on its host.'
    }
  },
  {
    path: `${STORE}/2026-Q4-desktop-and-mobile-performance-survey-results-final-v3.zip`,
    size: 777_000,
    state: { status: 'done', savedPath: '/Users/demo/Downloads/survey.zip' }
  },
  { path: `${STORE}/notes`, size: null, state: { status: 'idle' } }
]

function Cards(): React.JSX.Element {
  return (
    <div
      className="native-chat-appearance flex flex-col gap-1.5 bg-chat-canvas p-3"
      style={nativeChatAppearanceStyle({})}
    >
      {cards.map((card) => (
        <BotFileCardView
          key={card.path}
          {...card}
          onStart={() => {}}
          onCancel={() => {}}
          onOpen={() => {}}
          onShowFolder={card.state.status === 'done' ? () => {} : null}
        />
      ))}
    </div>
  )
}

// Every state at chat width, and in a narrow column where the stem truncates before the extension.
export const states = defineFixture({ width: 420, render: () => <Cards /> })
export const narrow = defineFixture({ width: 240, render: () => <Cards /> })

const progression: BotFileDownloadState[] = [
  { status: 'running', bytes: 0.9 * MIB, total: 36 * MIB, speed: 812 * 1024 },
  { status: 'running', bytes: 9.99 * MIB, total: 36 * MIB, speed: 8.43 * MIB },
  { status: 'running', bytes: 10.2 * MIB, total: 36 * MIB, speed: 10.1 * MIB },
  { status: 'running', bytes: 35.9 * MIB, total: 36 * MIB, speed: 9.6 * MIB }
]

// One download a moment apart: the figures keep their unit, precision and width as they change.
export const progress = defineFixture({
  width: 420,
  render: () => (
    <div
      className="native-chat-appearance flex flex-col gap-1.5 bg-chat-canvas p-3"
      style={nativeChatAppearanceStyle({})}
    >
      {progression.map((state) => (
        <BotFileCardView
          key={state.status === 'running' ? state.bytes : 0}
          path={`${STORE}/weekly-report.zip`}
          size={36 * MIB}
          state={state}
          onStart={() => {}}
          onCancel={() => {}}
          onOpen={() => {}}
          onShowFolder={null}
        />
      ))}
    </div>
  )
})
