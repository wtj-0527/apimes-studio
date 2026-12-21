import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import {
  applyApimesBrand,
  applyApimesMachineNames,
  verbatim
} from '../../shared/branding/apimes-brand'
import { botItemRequestMail } from '../bots/bot-items-mail-text'
import { brandMailCardText } from '../runtime/orchestration/mailbox/structured-mail/apimes-mail-card-brand'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { orchestrationMailNotice } from '../../shared/agent-session/journal/agent-session-message-source'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const TITLE = '清理 APIMes Studio 的 Orca 残留'

describe('what people and bots wrote stays as written', () => {
  it('keeps a span cut off by a line or length limit', () => {
    const marked = verbatim(`${TITLE}\nmore`)
    expect(applyApimesBrand(`Orca: ${marked.split('\n')[0]}`)).toBe(`APIMes: ${TITLE}`)
    expect(applyApimesBrand(`${marked.split('\n')[1]} in Orca`)).toBe('more in APIMes')
  })

  it('maps only commands and paths in CLI JSON', () => {
    expect(applyApimesMachineNames(`{"title":"${TITLE}","next":"orca bot item show 2"}`)).toBe(
      `{"title":"${TITLE}","next":"apimes bot item show 2"}`
    )
  })

  it('writes item mail in the app’s name around the item’s own words', () => {
    const mail = botItemRequestMail({ uid: 'u1', title: TITLE, doneMeans: 'Orca 字样消失' })
    expect(mail.subject).toBe(`New item: ${TITLE}`)
    expect(mail.body).toContain(`"${TITLE}"`)
    expect(mail.body).toContain('Done means: Orca 字样消失')
    expect(mail.body).toContain('`apimes bot item show u1`')
    expect(mail.body).not.toMatch(/[\uFDD0-\uFDD2]/)
  })

  it('rebrands a mail card’s banner but not the mail, and moves the mail’s ranges', () => {
    const banner = '──── From: Orca (status) ────\nSubject: '
    const text = `${banner}${TITLE}\nOrca said hi\n[Reply: orca orchestration reply --id m1]`
    const subject = [banner.length, banner.length + TITLE.length] as const
    const body = [subject[1] + 1, subject[1] + 1 + 'Orca said hi'.length] as const
    const card: AgentJournalMessageItem = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }],
      from: {
        kind: 'agent',
        senders: [],
        orchestration: {
          message: 'mail-notice',
          mailbox: 'x',
          dispatchId: null,
          messages: [{ messageId: 'm1', runId: 'r', from: 'a', content: { subject, body } }]
        }
      }
    }
    const branded = brandMailCardText(card, 0, new Set(['m1']))
    expect(branded.text).toBe(
      `──── From: APIMes Studio (status) ────\nSubject: ${TITLE}\nOrca said hi\n[Reply: apimes orchestration reply --id m1]`
    )
    const moved = orchestrationMailNotice(branded.from)?.messages[0]?.content
    expect(moved && branded.text.slice(...moved.subject)).toBe(TITLE)
    expect(moved?.body && branded.text.slice(...moved.body)).toBe('Orca said hi')
  })
})
