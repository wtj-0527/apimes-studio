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
  { path: `${STORE}/metrics.csv`, size: 12, state: { status: 'done', savedPath: '/Downloads/m' } },
  {
    path: `${STORE}/design-review.png`,
    size: 1.4 * MIB,
    state: {
      status: 'failed',
      reason: "Couldn't download. Retry when connected.",
      detail: 'Unable to read this attachment on its host.'
    }
  },
  { path: `${STORE}/notes`, size: null, state: { status: 'idle', cancelled: true } }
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
        />
      ))}
    </div>
  )
}

// Every state at chat width, and in a narrow column where the stem truncates before the extension.
export const states = defineFixture({ width: 420, render: () => <Cards /> })
export const narrow = defineFixture({ width: 240, render: () => <Cards /> })
