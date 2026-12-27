import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import {
  applyApimesBrand,
  applyApimesMachineNames,
  verbatim
} from '../../shared/branding/apimes-brand'
import { botItemRequestMail } from '../bots/items/bot-items-mail-text'
import { brandMailCardText } from '../runtime/orchestration/mailbox/structured-mail/apimes-mail-card-brand'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { orchestrationMailNotice } from '../../shared/agent-session/journal/agent-session-message-source'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import { automationResultsPreamble } from '../../shared/bots/automations/bot-automation-result-note'
import { applyApimesAgentBrandOutsideQuotes } from '../../shared/branding/apimes-agent-text-brand'
import { sideChatHandoverMail } from '../bots/bot-side-chat-handover-mail'
import {
  automationRunPromptNoticeId,
  notifyAutomationRunPrompt
} from '../automations/observation/automation-run-owner-notice'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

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

  it('writes the app’s system mail in its name around titles people and bots wrote', () => {
    const handover = sideChatHandoverMail({
      chatId: 'c1',
      chatTitle: 'Orca 迁移',
      reason: 'closed',
      items: [{ number: 2, title: TITLE, status: 'working' }],
      totalItems: 1,
      runCount: 0,
      workers: [{ id: 'd1', title: 'Rename Orca' }],
      automations: [{ id: 'a1', name: 'Orca nightly' }]
    })
    expect(handover.subject).toBe('Side chat "Orca 迁移" closed')
    expect(handover.body).toBe(
      [
        'Side chat "Orca 迁移" (chat:c1) was closed. APIMes Studio handed its custody over to Home Chat, so worker reports, item mail, and linked waits now route here.',
        `Open items: #2 "${TITLE}" (in progress).`,
        'Active workers: dispatch:d1 ("Rename Orca").',
        'Active waits/automations routed here: "Orca nightly".'
      ].join('\n')
    )

    const db = new OrchestrationDb(':memory:')
    const deps = { getDb: () => db, notify: () => {} }
    const run = { id: 'r1', automationId: 'a1', title: 't', chatSessionId: null }
    const to = testOrcaSessionId('11111111-1111-4111-8111-111111111111')
    notifyAutomationRunPrompt(deps, to, run, 'Orca nightly', {
      kind: 'question',
      promptId: 'p1',
      what: 'Keep Orca?'
    })
    const mail = db.inbox.getMessageById(automationRunPromptNoticeId('r1', 'p1'))
    expect(mail?.subject).toBe('Automation "Orca nightly" is waiting on a question')
    expect(mail?.body).toContain('Prompt: Keep Orca?')
    expect(mail?.body).toContain('apimes automations runs --id a1')
    expect(`${mail?.subject}${mail?.body}`).not.toMatch(/[\uFDD0-\uFDD2]|orca automations/)
    db.close()
  })

  it('keeps automation results as written in the copy an agent gets', () => {
    const note = {
      automationId: 'a1',
      automationName: 'Orca nightly',
      botName: 'b',
      runId: 'r1',
      trigger: 'schedule' as const,
      outcome: 'finished' as const,
      result: 'Removed Orca strings',
      at: 0
    }
    const text = applyApimesAgentBrandOutsideQuotes(automationResultsPreamble([note], () => '9:00'))
    expect(text).toContain('- 9:00, Orca nightly, finished: Removed Orca strings]')
    expect(text).not.toMatch(/[\uFDD0-\uFDD2]/)
  })
})
