import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { ConnectorActionRequest } from '../connector-cloud/connector-actions'
import { answerGitHubThread, GITHUB_ANSWER_STALE_MS } from './bot-github-answer'
import { noticeUnsentAnswer } from './bot-github-answer-notice'
import { BotHeldActions, type HeldActionSend } from './bot-held-actions'
import { BotHeldActionsStore } from './bot-held-actions-store'
import { BOT_ITEMS_OPS, callBotItemsOp, type BotItemsRemote } from './items/bot-items-ops'
import { BotItemsStore } from './items/bot-items-store'

const NOW = 1_800_000_000_000
const THREAD = 'github:10:30:17'
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((run) => run()))

// The real held writes and items; only the connector is faked, answering as it does.
function setup(approval: boolean, postRefusal?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'github-answer-'))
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
  const send: HeldActionSend = async (request) => {
    sent.push(request)
    if (request.verb === 'read') {
      return {
        ok: true,
        result: {
          target: { ref: THREAD },
          facts: { url: 'https://github.com/o/feedback/issues/17', title: 'It breaks' },
          messages: [{ at: 1000 }],
          access: { canPost: postRefusal === undefined }
        }
      }
    }
    return postRefusal
      ? { ok: false, refusal: postRefusal, message: 'Refused.' }
      : { ok: true, result: { target: { ref: `${THREAD}:99` }, url: 'https://github.com/c' } }
  }
  const held = new BotHeldActions(
    new BotHeldActionsStore(join(dir, 'held.json')),
    () => remote,
    send,
    () => NOW
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the answer reads only id and outboundApproval.
  const bot = {
    id: 'dev',
    name: '开发',
    ...(approval ? { outboundApproval: ['github'] } : {})
  } as Bot
  const writer = {
    bot,
    actor: { kind: 'bot' as const, botId: 'dev', chatId: 'chat' },
    source: { kind: 'home' as const, title: null },
    actsForAccounts: null
  }
  const answer = (turnId = NOW - 1000, unanswered?: true) =>
    answerGitHubThread(
      {
        now: () => NOW,
        chatOf: () => ({ bot, writer }),
        send,
        hold: (w, request, blocked) => held.hold(w, request, undefined, { blocked }),
        notice: (w, unsent) => noticeUnsentAnswer(remote, w, unsent, NOW)
      },
      {
        replyId: 'r1',
        conversation: { source: 'github', externalId: THREAD },
        turnId,
        text: '已收到',
        ...(unanswered ? { unanswered } : {})
      }
    )
  const posts = () => sent.filter((request) => request.verb === 'post')
  return { items, held, answer, posts, sent }
}

it('holds an answer for approval and never posts it before the owner approves', async () => {
  const { items, held, answer, posts } = setup(true)
  expect((await answer()).ok).toBe(true)
  expect(posts()).toEqual([])
  const item = items.byNumber(1)!
  expect(item.status).toBe('needs_you')
  const { eventId } = items.ownerComment(
    item.uid,
    '批准发送',
    { kind: 'owner' },
    [],
    NOW,
    undefined,
    item.questionEvent ?? undefined
  )
  await held.ownerAnswered(item.uid, eventId!)
  expect(posts()).toHaveLength(1)
  expect(posts()[0]).toMatchObject({ ref: THREAD, turnFor: 'owner', args: { postId: 'r1' } })
})

it('posts nothing for an answer older than its request, or for a turn that wrote none', async () => {
  const { answer, sent, items } = setup(false)
  expect((await answer(NOW - GITHUB_ANSWER_STALE_MS - 1)).ok).toBe(true)
  expect((await answer(NOW - 1000, true)).ok).toBe(true)
  expect(sent).toEqual([])
  expect(items.byNumber(1)).toBeFalsy()
})

it('settles a refused answer on a Needs you item that says why, rather than retrying', async () => {
  const { answer, posts, items } = setup(false, 'bot_not_allowed')
  expect((await answer()).ok).toBe(true)
  expect(posts()).toHaveLength(1)
  expect(items.byNumber(1)?.status).toBe('needs_you')
})
