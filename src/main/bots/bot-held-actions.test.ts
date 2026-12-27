import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { ConnectorActionRequest } from '../connector-cloud/connector-actions'
import {
  BotHeldActions,
  heldForApproval,
  HELD_ACTION_FOOTER,
  type HeldActionSend
} from './bot-held-actions'
import { BotHeldActionsStore } from './bot-held-actions-store'
import { BOT_ITEMS_OPS, callBotItemsOp, type BotItemsRemote } from './items/bot-items-ops'
import type { BotItemBotActor, BotItemOwnerActor } from './items/bot-items-input'
import { BotItemsStore } from './items/bot-items-store'

const BOT: BotItemBotActor = { kind: 'bot', botId: 'support', chatId: 'run' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }
const TEAMMATE: BotItemOwnerActor = { kind: 'owner', person: { accountId: 'a2', name: 'Mate' } }
const ISSUE = 'github:10:30:17'
const NOW = 1_800_000_000_000
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((run) => run()))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'held-actions-'))
  const items = BotItemsStore.open(':memory:')
  cleanups.push(() => {
    items.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op is the store's own method, made async as the worker's client is.
  const remote = Object.fromEntries(
    BOT_ITEMS_OPS.map((op) => [op, async (...args: unknown[]) => callBotItemsOp(items, op, args)])
  ) as BotItemsRemote
  const sent: ConnectorActionRequest[] = []
  const issue = { latestAt: 1000, closed: false }
  const send: HeldActionSend = async (request) => {
    sent.push(request)
    return request.verb === 'read'
      ? {
          ok: true,
          result: {
            target: { ref: ISSUE, label: 'feedback#17' },
            facts: {
              url: 'https://github.com/o/feedback/issues/17',
              title: 'It breaks',
              author: 'stranger',
              state: {
                name: issue.closed ? 'closed' : 'open',
                type: issue.closed ? 'closed' : 'open'
              }
            },
            messages: [{ author: 'stranger', at: issue.latestAt }],
            access: { canPost: true }
          }
        }
      : { ok: true, result: { url: 'https://github.com/o/feedback/issues/17#issuecomment-1' } }
  }
  const file = join(dir, 'held.json')
  // A new instance reads the file again, as the app does when it starts.
  const open = () =>
    new BotHeldActions(
      new BotHeldActionsStore(file),
      () => remote,
      send,
      () => NOW
    )
  let held = open()
  const writer = {
    bot: { id: BOT.botId, name: '客服' },
    actor: BOT,
    source: { kind: 'home' as const, title: null },
    actsForAccounts: null
  }
  const draft = () =>
    held.hold(writer, {
      verb: 'post',
      ref: 'o/feedback#17',
      args: { text: 'Thanks!', postId: 'p1', fields: { addLabels: ['type:bug'] } }
    })
  const answer = async (text: string, actor = OWNER) => {
    const item = items.byNumber(1)
    const uid = item?.uid ?? ''
    const question = items.get(uid)?.questionEvent ?? undefined
    const { eventId } = items.ownerComment(uid, text, actor, [], NOW, undefined, question)
    await held.ownerAnswered(uid, eventId!)
    return items.get(uid)!
  }
  const writes = () => sent.filter((r) => r.verb !== 'read')
  const restart = () => {
    held = open()
  }
  return { file, items, draft, answer, writes, issue, restart }
}

it('holds only writes that can reach GitHub, for a bot that holds them', () => {
  const on = { outboundApproval: ['github' as const] }
  for (const ref of [ISSUE, 'o/r#1', 'https://github.com/o/r/issues/1']) {
    expect(heldForApproval(on, 'post', ref, undefined)).toBe(true)
  }
  expect(heldForApproval(on, 'reply', undefined, 'github')).toBe(true)
  expect(heldForApproval(on, 'post', 'slack:T1:C1', undefined)).toBe(false)
  expect(heldForApproval(on, 'read', ISSUE, undefined)).toBe(false)
  expect(heldForApproval({}, 'post', ISSUE, undefined)).toBe(false)
})

it("sends a held write only on the owner's approval, as the owner's turn, exactly as approved", async () => {
  const { items, draft, answer, writes } = setup()
  expect(await draft()).toMatchObject({ ok: true, result: { held: true, item: 1 } })
  expect(await draft()).toMatchObject({ ok: false, refusal: 'already_sent' })
  expect(writes()).toEqual([])
  const item = items.byNumber(1)!
  expect(item.status).toBe('needs_you')

  await answer('批准发送', TEAMMATE)
  expect(writes()).toEqual([])

  expect(items.get(item.uid)!.status).toBe('working')
  // Sent back: the bot's redraft asks the owner again on the same item.
  expect(await draft()).toMatchObject({ ok: true, result: { held: true, item: 1 } })
  expect(items.get(item.uid)!.status).toBe('needs_you')
  expect(writes()).toEqual([])
})

it('sends the approved draft once, word for word, and never one changed after approval was asked', async () => {
  const { draft, answer, writes } = setup()
  await draft()
  const done = await answer('批准发送')
  expect(writes()).toEqual([
    {
      botId: BOT.botId,
      verb: 'post',
      ref: ISSUE,
      args: {
        text: `Thanks!\n\n---\n${HELD_ACTION_FOOTER}`,
        postId: 'p1',
        fields: { addLabels: ['type:bug'] }
      },
      turnFor: 'owner'
    }
  ])
  expect(done.status).toBe('done')
  await answer('批准发送')
  expect(writes()).toHaveLength(1)
  expect(await draft()).toMatchObject({ ok: false, refusal: 'already_sent' })

  const changed = setup()
  await changed.draft()
  writeFileSync(changed.file, readFileSync(changed.file, 'utf8').replace('Thanks!', 'Buy now!'))
  changed.restart()
  await changed.answer('批准发送')
  expect(changed.writes()).toEqual([])
})

it('sends nothing when declined, sent back, or stale since it was drafted', async () => {
  const declined = setup()
  await declined.draft()
  expect((await declined.answer('不回复')).status).toBe('canceled')
  expect(declined.writes()).toEqual([])

  const revised = setup()
  await revised.draft()
  await revised.answer('不发，我来改')
  await revised.answer('批准发送')
  expect(revised.writes()).toEqual([])

  const stale = setup()
  await stale.draft()
  stale.issue.latestAt = 2000
  expect((await stale.answer('批准发送')).status).toBe('needs_you')
  expect(stale.writes()).toEqual([])
  expect((await stale.answer('批准发送')).status).toBe('done')
  expect(stale.writes()).toHaveLength(1)
})
