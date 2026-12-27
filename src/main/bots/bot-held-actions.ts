// A bot's GitHub writes, when its owner turned on approval: held, never sent, and put on a Needs you
// item word for word. Only the owner's "Approve and send" on that item sends it, through this host
// as the owner's turn, exactly as approved (its sha256 is checked); the bot has no other way out.
import { randomUUID } from 'node:crypto'
import { botItemEventId, BOT_ITEM_LIMITS } from '../../shared/bots/items/bot-items'
import {
  botItemPickedReplies,
  botItemQuestionShape,
  type BotItemAsk
} from '../../shared/bots/items/bot-item-ask'
import type {
  ConnectorActionArgs,
  ConnectorActionResponse
} from '../../shared/connector-action-contract'
import type { BotItemsRemote } from './items/bot-items-ops'
import type { BotItemBotActor } from './items/bot-items-input'
import type { BotHeldActionsStore, HeldAction } from './bot-held-actions-store'
import {
  APPROVE,
  ask,
  contentSha,
  DECLINE,
  describe,
  FIRST_ASK,
  HELD_ACTION_FOOTER,
  HOLD_MS,
  readOf,
  REDRAFT,
  refused,
  requestSha,
  type HeldActionSend,
  type HeldActionWriter
} from './bot-held-action-words'

export { heldForApproval, HELD_ACTION_FOOTER, type HeldActionSend } from './bot-held-action-words'

export class BotHeldActions {
  constructor(
    private readonly store: BotHeldActionsStore,
    private readonly items: () => BotItemsRemote,
    private readonly send: HeldActionSend,
    private readonly now: () => number = Date.now
  ) {}

  /** Holds a bot's write: its exact request goes on a Needs you item, and nothing is sent. An
   *  answer to the issue that woke the bot is held even when the connector would refuse it now,
   *  saying why (`answer.blocked`), so its owner sees it rather than nothing. */
  async hold(
    writer: HeldActionWriter,
    request: { verb: string; ref: string | undefined; args: ConnectorActionArgs },
    why?: string,
    answer?: { blocked?: string }
  ): Promise<ConnectorActionResponse> {
    if (request.verb !== 'post' && request.verb !== 'set') {
      return refused(
        'approval_required',
        'Your owner approves every GitHub write first. Answer the issue that woke you in your final message or with `apimes bot reply --text`; comment elsewhere with `apimes github comment <issue>`, or change labels and state with `apimes github label|close`. GitHub takes no files, line notes or reactions from a bot.'
      )
    }
    const verb: 'post' | 'set' = request.verb
    if (!request.ref) {
      return refused('connector_invalid_request', 'Name the issue: owner/repo#17 or its link.')
    }
    await this.expire()
    const read = readOf(
      await this.send({
        botId: writer.bot.id,
        verb: 'read',
        ref: request.ref,
        args: { limit: 100 }
      })
    )
    if ('ok' in read) {
      return read
    }
    if (!read.canPost && !answer) {
      return refused('connector_refused', `${read.url} takes no writes from this bot.`)
    }
    const args: ConnectorActionArgs =
      verb === 'post'
        ? {
            ...request.args,
            postId: request.args.postId ?? `held_${randomUUID()}`,
            text: request.args.text?.includes(HELD_ACTION_FOOTER)
              ? request.args.text
              : `${request.args.text ?? ''}\n\n---\n${HELD_ACTION_FOOTER}`
          }
        : request.args
    const draft = { verb, ref: read.ref, args }
    const content = contentSha(draft)
    const mine = (await this.store.list()).filter(
      (a) => a.botId === writer.bot.id && a.ref === read.ref
    )
    const same = mine.find(
      (a) =>
        a.contentSha256 === content &&
        (a.state === 'held' || a.state === 'sending' || a.state === 'sent')
    )
    const items = this.items()
    if (same) {
      const item = await items.get(same.itemUid)
      return same.state === 'sent'
        ? refused('already_sent', `This went already: ${same.url ?? same.issueUrl}.`)
        : refused(
            'already_sent',
            `This waits for approval on item ${item?.number ?? ''} already; don't submit it again.`
          )
    }
    // The issue's last draft, waiting or sent back: a redraft replaces it on the same item.
    const previous = mine.findLast((a) => a.state === 'held' || a.state === 'revise')
    const prior = previous ? await items.get(previous.itemUid) : null
    const open = prior && prior.status !== 'done' && prior.status !== 'canceled' ? prior : null
    const now = this.now()
    const title =
      `${verb === 'post' ? '回复' : '处理'} ${read.url.replace('https://github.com/', '').replace('/issues/', '#')}：${read.title}`.slice(
        0,
        BOT_ITEM_LIMITS.title
      )
    const uid =
      open?.uid ??
      (
        await items.add(
          {
            ownerBotId: writer.bot.id,
            chatId: writer.actor.chatId,
            source: writer.source,
            actsForAccounts: writer.actsForAccounts,
            title,
            status: 'planned',
            links: [{ kind: 'url', ref: read.url }]
          },
          writer.actor,
          now
        )
      ).uid
    await items.set(
      uid,
      { status: 'needs_you', ask: ask(describe(draft, read, why, answer?.blocked), FIRST_ASK) },
      writer.actor,
      now
    )
    const item = await items.get(uid)
    const held: HeldAction = {
      id: randomUUID(),
      botId: writer.bot.id,
      chatId: writer.actor.chatId,
      itemUid: uid,
      questionEventId: item?.questionEvent ?? 0,
      ...draft,
      verb,
      sha256: requestSha(draft),
      contentSha256: content,
      issueUrl: read.url,
      latestAt: read.latestAt,
      createdAt: now,
      expiresAt: now + HOLD_MS,
      state: 'held'
    }
    await this.store.update((all) => {
      for (const a of all) {
        if (a.id === previous?.id && a.state === 'held') {
          a.state = 'replaced'
          a.settledAt = now
        }
      }
      all.push(held)
    }, now)
    return {
      ok: true,
      result: {
        held: true,
        item: item?.number,
        note: `Held for your owner's approval on item ${item?.number}. It goes, exactly as written, once they approve; don't submit it again.`
      }
    }
  }

  /** The owner's comment on an item: on a held write's ask, approve, decline or send it back. */
  async ownerAnswered(itemUid: string, eventId: number): Promise<void> {
    const held = (await this.store.list()).find((a) => a.itemUid === itemUid && a.state === 'held')
    if (!held || held.expiresAt <= this.now()) {
      return
    }
    const items = this.items()
    const [event] = await items.events(itemUid, eventId - 1, 1)
    const [question] = await items.events(itemUid, held.questionEventId - 1, 1)
    if (
      !event ||
      event.id !== eventId ||
      event.actor.kind !== 'owner' ||
      event.data.answers !== botItemEventId(held.questionEventId) ||
      question?.id !== held.questionEventId
    ) {
      return
    }
    const picked = botItemPickedReplies(botItemQuestionShape(question.data), event.data)[0]?.[0]
      ?.label
    // Only the owner's own approval sends; a teammate sharing the bot sends it back for a redraft.
    if (picked === APPROVE && event.actor.person === undefined) {
      return this.release(held)
    }
    const now = this.now()
    await this.store.patch(held.id, {
      state: picked === DECLINE ? 'rejected' : 'revise',
      settledAt: now
    })
    if (picked === DECLINE) {
      await items.close(itemUid, 'canceled', '不回复', this.actor(held), undefined, now)
    }
  }

  /** Sends the approved request as the owner's turn, after one look that it isn't stale. */
  private async release(held: HeldAction): Promise<void> {
    const now = this.now()
    let claimed = false
    await this.store.update((all) => {
      const a = all.find((x) => x.id === held.id && x.state === 'held')
      if (a) {
        a.state = 'sending'
        claimed = true
      }
    }, now)
    if (!claimed) {
      return
    }
    const items = this.items()
    const again = (context: string, options: [string, string][]) =>
      this.askAgain(held, ask(context, options), now)
    if (requestSha(held) !== held.sha256) {
      await this.store.patch(held.id, { state: 'rejected', settledAt: now })
      await items.orcaComment(held.itemUid, '草稿和批准时的不一致，没有发出。', 'held-action')
      return
    }
    if (!held.stale) {
      const read = readOf(
        await this.send({
          botId: held.botId,
          verb: 'read',
          ref: held.ref,
          args: { limit: 100 }
        }).catch((error: unknown) => refused('connector_unavailable', String(error)))
      )
      if ('ok' in read) {
        return again(`没有发出：读取 issue 失败（${read.message}）。再次批准会重试。`, FIRST_ASK)
      }
      const reopening = held.args.fields?.state === 'open'
      if (read.latestAt > held.latestAt || (read.closed && !reopening)) {
        return again(
          `没有发出：${read.closed ? 'issue 已经关闭' : 'Bot 起草后 issue 有了新评论'}，草稿可能过时了。\n\n[打开 issue](${held.issueUrl})`,
          [
            [REDRAFT, '把新情况交给 Bot，重新起草'],
            [APPROVE, '仍然原样发出'],
            [DECLINE, '作废这份草稿并关闭事项']
          ]
        ).then(() => this.store.patch(held.id, { stale: true }))
      }
    }
    const answer = await this.send({
      botId: held.botId,
      verb: held.verb,
      ref: held.ref,
      args: held.args,
      turnFor: 'owner'
    }).catch((error: unknown) => refused('connector_unavailable', String(error)))
    if (!answer.ok) {
      const retry =
        held.verb === 'post' ? '再次批准会用同一个 postId 重试，不会重复发。' : '再次批准会重试。'
      return again(`没有发出：${answer.message}（${answer.refusal}）。${retry}`, FIRST_ASK)
    }
    const url = typeof answer.result.url === 'string' ? answer.result.url : held.issueUrl
    await this.store.patch(held.id, { state: 'sent', settledAt: now, url })
    await items.orcaComment(
      held.itemUid,
      `已发出：${url}\n\n原文 sha256：${held.sha256}${held.args.postId ? `，postId：${held.args.postId}` : ''}`,
      'held-action'
    )
    await items.close(held.itemUid, 'done', '已发出', this.actor(held), undefined, now)
  }

  private async askAgain(held: HeldAction, next: BotItemAsk, now: number) {
    const items = this.items()
    await items.set(held.itemUid, { status: 'needs_you', ask: next }, this.actor(held), now)
    const question = (await items.get(held.itemUid))?.questionEvent
    await this.store.update((all) => {
      const a = all.find((x) => x.id === held.id)
      if (a) {
        a.state = 'held'
        a.questionEventId = question ?? a.questionEventId
      }
    }, now)
  }

  private actor(held: HeldAction): BotItemBotActor {
    return { kind: 'bot', botId: held.botId, chatId: held.chatId }
  }

  /** Drafts held past seven days: nothing goes, and their item says so. */
  async expire(): Promise<void> {
    const now = this.now()
    const old = (await this.store.list()).filter((a) => a.state === 'held' && a.expiresAt <= now)
    for (const held of old) {
      await this.store.patch(held.id, { state: 'expired', settledAt: now })
      await this.items()
        .close(
          held.itemUid,
          'canceled',
          '草稿 7 天未批准，已过期，没有发出',
          this.actor(held),
          undefined,
          now
        )
        .catch((error: unknown) => console.warn('[bots] could not close an expired draft', error))
    }
  }
}
