import { expect, it } from 'vitest'
import { message, messageFixture, target } from './writing/journal-sql-message.test-fixture'
import { readJournalDomainClientForms } from './items/journal-domain-item-presentation'
import { storedMessageBody } from './durable-rows/journal-storage-schema'
import { SendBody } from '../../../shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { projectStructuredItemToNativeChat } from '../../../shared/agent-session/view/structured-agent-session-projection'
import {
  agentSessionSendBodyFingerprint,
  agentSessionSendFields
} from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'

const legacy = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: '> first\n\nsecond' }]
} as const
it('keeps reply identity in the journal, history and live rows without changing provider echo matching', async () => {
  const plain = SendBody.parse(legacy)
  expect(plain).toEqual(legacy)
  const body = SendBody.parse({ ...legacy, replyToMessageId: 'orca:original' })
  expect(storedMessageBody.parse(body)).toEqual({ ...legacy, replyToMessageId: 'orca:original' })
  expect(agentSessionSendBodyFingerprint('chat', body)).toBe(
    agentSessionSendBodyFingerprint('chat', plain)
  )
  expect(agentSessionSendFields({ body })).not.toEqual(agentSessionSendFields({ body: plain }))
  const { db, commit, published } = messageFixture()
  try {
    await commit({ ...message('', 'reply'), body })
    const live = published[0]!.publication!.items[0]!
    const history = readJournalDomainClientForms(db, target, ['orca:reply']).get('orca:reply')!.item
    for (const item of [live, history]) {
      expect(projectStructuredItemToNativeChat(item)).toMatchObject({
        replyToMessageId: 'orca:original',
        blocks: legacy.blocks
      })
      expect(projectStructuredItemToNativeChat({ ...item, body: plain })).not.toHaveProperty(
        'replyToMessageId'
      )
      expect(
        projectStructuredItemToNativeChat({
          ...item,
          body: { ...body, replyToMessageId: item.itemId }
        })
      ).not.toHaveProperty('replyToMessageId')
    }
  } finally {
    db.close()
  }
})
it('rejects malformed reply targets on send', () => {
  for (const replyToMessageId of ['', '  ', 42, 'x'.repeat(513)]) {
    expect(SendBody.safeParse({ ...legacy, replyToMessageId }).success).toBe(false)
  }
})
