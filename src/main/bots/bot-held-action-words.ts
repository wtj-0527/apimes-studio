// What a held GitHub write says and checks: which writes are held, how the owner's ask reads, and
// the digests that tie what goes to what was approved.
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { Bot } from '../../shared/bot-types'
import { BOT_ITEM_LIMITS } from '../../shared/bots/items/bot-items'
import type { BotItemAsk } from '../../shared/bots/items/bot-item-ask'
import type { ConnectorActionResponse } from '../../shared/connector-action-contract'
import type { ConnectorActionRequest } from '../connector-cloud/connector-actions'
import type { BotItemBotActor } from './items/bot-items-input'
import type { BotItemSource } from './items/bot-items-schema'
import type { HeldAction } from './bot-held-actions-store'

export const HOLD_MS = 7 * 86400000
const WRITE_VERBS: ReadonlySet<string> = new Set([
  'post',
  'set',
  'edit',
  'delete',
  'reply',
  'attach',
  'react'
])
export const APPROVE = '批准发送'
export const REVISE = '不发，我来改'
export const DECLINE = '不回复'
export const REDRAFT = '让 Bot 重新起草'
const NOT_ALLOWED = '这个 Bot 或这个仓库不在连接服务的 GitHub 写入名单里，需要运维加入'
export const HELD_ACTION_FOOTER = '<sub>本回复由 APIMes 客服 Bot 起草，经人工审核后发出。</sub>'

/** Sends one request to the cloud as the bot; a refusal comes back as its answer. */
export type HeldActionSend = (request: ConnectorActionRequest) => Promise<ConnectorActionResponse>

export type HeldActionWriter = {
  bot: Pick<Bot, 'id' | 'name'>
  actor: BotItemBotActor
  source: BotItemSource
  actsForAccounts: readonly string[] | null
}

export type Read = {
  ref: string
  url: string
  title: string
  author: string
  state: string
  closed: boolean
  latestAt: number
  canPost: boolean
}

/** Whether a bot's request must wait for its owner: a write that can reach GitHub (a GitHub ref,
 *  link or owner/repo#n, or the GitHub conversation the run answers), by a bot that holds them. */
export function heldForApproval(
  bot: Pick<Bot, 'outboundApproval'>,
  verb: string,
  ref: string | undefined,
  conversationSource: string | undefined
): boolean {
  if (!bot.outboundApproval?.includes('github') || !WRITE_VERBS.has(verb)) {
    return false
  }
  const target = ref?.trim()
  if (!target) {
    return conversationSource === 'github'
  }
  return (
    target.startsWith('github:') ||
    /^https?:\/\/(www\.)?github\.com\//i.test(target) ||
    /^[\w.-]+\/[\w.-]+#\d+$/.test(target)
  )
}

export const sha = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const requestSha = (a: Pick<HeldAction, 'verb' | 'ref' | 'args'>) =>
  sha([a.verb, a.ref, a.args])
export const contentSha = (a: Pick<HeldAction, 'verb' | 'ref' | 'args'>) => {
  const { postId: _postId, ...args } = a.args
  return sha([a.verb, a.ref, args])
}
export type Refused = Extract<ConnectorActionResponse, { ok: false }>
export const refused = (refusal: string, message: string): Refused => ({
  ok: false,
  refusal,
  message
})

// The parts of a GitHub read a held write uses: the issue, its newest message, and whether it writes.
const ReadSchema = lazyZodSchema(() =>
  z.object({
    target: z.object({ ref: z.string().min(1) }),
    facts: z.object({
      url: z.string().min(1),
      title: z.string().optional(),
      author: z.string().optional(),
      state: z.object({ name: z.string().optional(), type: z.string().optional() }).optional()
    }),
    messages: z.array(z.object({ at: z.number().optional() })).optional(),
    access: z.object({ canPost: z.boolean().optional() }).optional()
  })
)

export function readOf(answer: ConnectorActionResponse): Read | Refused {
  if (!answer.ok) {
    return answer
  }
  const parsed = ReadSchema.safeParse(answer.result)
  if (!parsed.success) {
    return refused('connector_invalid_request', "Orca Cloud didn't name the issue it read.")
  }
  const r = parsed.data
  return {
    ref: r.target.ref,
    url: r.facts.url,
    title: r.facts.title ?? '',
    author: r.facts.author ?? '',
    state: r.facts.state?.name ?? '',
    closed: r.facts.state?.type === 'closed',
    latestAt: Math.max(0, ...(r.messages ?? []).map((m) => m.at ?? 0)),
    canPost: r.access?.canPost === true
  }
}

/** What the request would do, in words, for its owner to approve. */
export function describe(
  action: Pick<HeldAction, 'verb' | 'args'>,
  read: Read,
  why: string | undefined,
  blocked?: string
) {
  const fields = action.args.fields
  const lines = [
    `**待批准**：批准后由 APIMes Studio 原样发出，Bot 不能再改。`,
    ...(blocked || !read.canPost
      ? ['', `**目前发不出**：${blocked ?? NOT_ALLOWED}。原因解决后再批准，会原样发出。`]
      : []),
    '',
    `- Issue：[${read.title || read.url}](${read.url})，作者 @${read.author}，状态 ${read.state}`
  ]
  if (fields?.addLabels?.length) {
    lines.push(`- 加标签：${fields.addLabels.join('、')}`)
  }
  if (fields?.removeLabels?.length) {
    lines.push(`- 去标签：${fields.removeLabels.join('、')}`)
  }
  if (fields?.state) {
    lines.push(`- 状态改为：${fields.state}`)
  }
  if (why?.trim()) {
    lines.push(`- Bot 的理由：${why.trim()}`)
  }
  if (action.args.text) {
    // A fence longer than any backtick run in the text, so it shows exactly what goes.
    const fence = '`'.repeat(
      Math.max(3, ...[...action.args.text.matchAll(/`+/g)].map((m) => m[0].length + 1))
    )
    lines.push('', '要发出的评论原文：', '', `${fence}text`, action.args.text, fence)
  } else {
    lines.push('- 不发评论')
  }
  return lines.join('\n')
}

export function ask(context: string, options: [string, string][]): BotItemAsk {
  return {
    context: context.slice(0, BOT_ITEM_LIMITS.text),
    questions: [
      {
        prompt: '发出吗？',
        options: options.map(([label, detail]) => ({ label, detail })),
        recommended: 0
      }
    ]
  }
}

export const FIRST_ASK: [string, string][] = [
  [APPROVE, '由 APIMes Studio 把上面的内容原样发到 GitHub'],
  [REVISE, '写下修改意见，Bot 会重新起草'],
  [DECLINE, '作废这份草稿并关闭事项']
]
