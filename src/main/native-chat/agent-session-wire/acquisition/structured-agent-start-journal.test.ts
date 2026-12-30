import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentJournalItemKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { codexProviderHandle } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { connectorOfferBody } from '../../../../shared/bots/connectors/bot-connector-offer'
import { readTestJournalItems } from '../../agent-session-journal/chat-reads/journal-observation.test-support'
import { createTrackedJournalOpener } from '../../agent-session-journal/store-lifecycle/journal-host-database-test-support'
import { agentSessionRecordFixture } from '../../testing/agent-session-record-test-fixture'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { structuredAgentStartJournal } from './structured-agent-start-journal'

const SESSION = 'session-cards'
const journals = createTrackedJournalOpener()
let directory: string | undefined

afterEach(async () => {
  await journals.closeAll()
  if (directory) {
    await rm(directory, { recursive: true, force: true })
  }
})

it('notes the running turn on an offer without giving the turn the row', async () => {
  directory = await mkdtemp(join(tmpdir(), 'chat-cards-'))
  const released = agentSessionRecordFixture({ sessionId: SESSION })
  const record = { ...released, lease: { ...released.lease, claimStatus: 'live' as const } }
  const journal = await journals.open({
    identity: {
      sessionId: SESSION,
      workspaceId: record.location.workspaceId,
      hostId: 'local',
      agent: 'codex',
      providerHandle: codexProviderHandle('thread-1')
    },
    stateDirectory: directory
  })
  const epoch = journal.openingCursor().epoch
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: appendAgentStart reads only these store and database ports.
  const deps = {
    journalDatabase: { sessionEpoch: async () => epoch },
    store: {
      getConversation: () => agentSessionConversationView(record),
      replacedRuntime: () => undefined
    }
  } as unknown as StructuredAgentSessionHostDeps
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reading the running turn uses only the journal and the live agent's fence.
  const session = { journal, child: { fence: 1 } } as unknown as StructuredAgentSessionHostSession
  const cards = structuredAgentStartJournal(
    () => deps,
    async () => session
  )
  const offer = (messageId: string) =>
    cards.appendAgentStart(
      { sessionId: SESSION, epoch, contextId: null },
      { body: connectorOfferBody({ botId: 'b1', source: 'github' }, 'Helper'), messageId },
      2000
    )
  await offer('idle')
  const turn = { provider: 'orca', clientMessageId: 'turn-1' } as const
  await journal.appendItem(
    turn,
    { kind: 'turn', turnId: 'turn-1', state: 'running', startedAt: 1000 },
    { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
  await offer('mid-turn')
  await cards.appendAgentStart(
    { sessionId: SESSION, epoch, contextId: null },
    { body: { kind: 'status', text: 'A plain line' }, messageId: 'plain' },
    3000
  )
  const items = await readTestJournalItems(journal)
  const scopeOf = (clientMessageId: string) =>
    items.find((item) => item.itemId === agentJournalItemKey({ provider: 'orca', clientMessageId }))
      ?.turnScope
  expect(scopeOf('idle')).toEqual({ kind: 'thread' })
  expect(scopeOf('mid-turn')).toEqual({ kind: 'thread', turnItemId: agentJournalItemKey(turn) })
  expect(scopeOf('plain')).toEqual({ kind: 'thread' })
})
