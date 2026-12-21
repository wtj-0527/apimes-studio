import { expect, it } from 'vitest'
import { structuredAgentSessionHostSupport } from '../../agent-session/mobile-structured-agent-session-host-support'
import { prepareMobileStructuredSendBody } from '../delivery/mobile-structured-send-body'
import { formatNativeChatQuote } from '../../../../../../src/shared/native-chat/input/quotes/native-chat-quote-selection'
import { splitReplyQuote } from './split-reply-quote'

it('retains the same quoted text on a strict legacy host and links only a negotiated reply', () => {
  const text = `${formatNativeChatQuote('one\n\ntwo')}answer`
  const prepare = (caps: string[]) =>
    prepareMobileStructuredSendBody(text, [], [], structuredAgentSessionHostSupport(caps), 'source')
  const old = prepare([])
  const current = prepare(['agent-session.reply.v1'])
  const blocks = [{ type: 'text', text: '> one\n>\n> two\n\nanswer' }]
  if (!old.ok || !current.ok) {
    throw new Error('send refused')
  }
  expect(old.body).toEqual({ kind: 'message', role: 'user', blocks })
  expect(current.body).toEqual({ ...old.body, replyToMessageId: 'source' })
  const row = { id: 'sent', source: 'transcript' as const, timestamp: 1 }
  expect(splitReplyQuote({ ...row, ...old.body })).toBeNull()
  expect(splitReplyQuote({ ...row, ...current.body })).toEqual({
    id: 'source',
    preview: 'one',
    blocks: [{ type: 'text', text: 'answer' }]
  })
  expect(
    splitReplyQuote({
      ...row,
      ...current.body,
      blocks: [{ type: 'text', text: '> quote\nkeep this\n\nanswer' }]
    })
  ).toBeNull()
})
