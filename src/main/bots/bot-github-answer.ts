// APIMes: a bot's answer to the GitHub issue that woke it. The APIMes connector takes no /replies, so
// the answer Slack's thread gets through /replies (the reply outbox, `bot reply --text`) goes as the
// connector's issue comment (/actions post), or waits on a Needs you item when its owner approves its
// GitHub writes. A refusal that won't pass on retry goes on a Needs you item too, never retried unseen.
import type {
  ConnectorActionArgs,
  ConnectorActionResponse
} from '../../shared/connector-action-contract'
import type { ConnectorReplyResponse } from '../../shared/connectors/connector-cloud-contract'
import type { Bot } from '../../shared/bot-types'
import type { ConnectorResult } from '../connector-cloud/connector-cloud-request'
import type { ConnectorActionRequest } from '../connector-cloud/connector-actions'
import type { ConnectorReplyBody } from '../connector-cloud/connector-replies'
import { heldForApproval, type HeldActionWriter } from './bot-held-action-words'

// The connector keeps a GitHub ask's delivery a day; an answer queued longer is never posted late.
export const GITHUB_ANSWER_STALE_MS = 86_400_000

// The connector's refusals that a retry of the same request never gets past.
const PERMANENT: ReadonlySet<string> = new Set([
  'unsupported',
  'plan_lapsed',
  'unknown_bot',
  'not_shared',
  'not_found',
  'not_an_issue',
  'invalid_request',
  'repo_not_allowed',
  'bot_not_allowed',
  'owner_approval_required',
  'github_refused',
  'postid_reused',
  'connector_refused',
  'connector_invalid_request',
  'approval_required'
])

export type GitHubAnswerDeps = {
  now: () => number
  /** The bot and chat a GitHub conversation is linked to; null when none is any more. */
  chatOf: (conversation: ConnectorReplyBody['conversation']) => {
    bot: Bot
    writer: HeldActionWriter | null
  } | null
  send: (request: ConnectorActionRequest) => Promise<ConnectorActionResponse>
  hold: (
    writer: HeldActionWriter,
    request: { verb: 'post'; ref: string; args: ConnectorActionArgs },
    blocked: string | undefined
  ) => Promise<ConnectorActionResponse>
  notice: (
    writer: HeldActionWriter,
    unsent: { place: string; reason: string; text: string }
  ) => Promise<unknown>
}

/** `github:<installation>:<repo>:<issue>`, the conversation's own ref less a member's suffix. */
export function gitHubThreadRef(externalId: string): string | null {
  return /^(github:\d+:\d+:\d+)(?::member:\d+)?$/.exec(externalId)?.[1] ?? null
}

const settled = (notice?: string): ConnectorResult<ConnectorReplyResponse> => ({
  ok: true,
  value: { status: 'queued', ...(notice ? { notices: [notice] } : {}) }
})

const retry = (refusal: string): ConnectorResult<ConnectorReplyResponse> => ({
  ok: false,
  status: refusal === 'rate_limited' ? 429 : 503,
  error: refusal,
  retryAfterMs: null
})

const reasonOf = (answer: Extract<ConnectorActionResponse, { ok: false }>) =>
  `${answer.message}（${answer.refusal}）`

/** Posts, holds, or sets aside one answer; a failed result is worth retrying, anything else settled it. */
export async function answerGitHubThread(
  deps: GitHubAnswerDeps,
  body: ConnectorReplyBody
): Promise<ConnectorResult<ConnectorReplyResponse>> {
  const ref = gitHubThreadRef(body.conversation.externalId)
  if (!ref || body.unanswered || deps.now() - body.turnId > GITHUB_ANSWER_STALE_MS) {
    return settled('Nothing was posted: no written answer, or its GitHub request is too old.')
  }
  const chat = deps.chatOf(body.conversation)
  if (!chat) {
    return settled('This answer was not posted: its chat no longer answers that issue.')
  }
  const { bot, writer } = chat
  const args = { text: body.text, postId: body.replyId }
  // Held, or refused for good: its owner sees it on an item, and its approval sends it as theirs.
  const hold = async (
    blocked: string | undefined
  ): Promise<ConnectorResult<ConnectorReplyResponse>> => {
    if (!writer) {
      console.warn('[bots] a GitHub answer could not be held: its chat is not the bot’s own')
      return settled('This answer was not posted, and could not be held for approval here.')
    }
    const held = await deps.hold(writer, { verb: 'post', ref, args }, blocked)
    if (held.ok || held.refusal === 'already_sent') {
      const note = held.ok ? held.result.note : held.message
      return settled(typeof note === 'string' ? note : undefined)
    }
    if (!PERMANENT.has(held.refusal)) {
      return retry(held.refusal)
    }
    await deps.notice(writer, { place: ref, reason: reasonOf(held), text: body.text })
    return settled(`This answer was not posted: ${held.message}. Your owner sees why on an item.`)
  }
  if (heldForApproval(bot, 'post', ref, 'github')) {
    return hold(undefined)
  }
  // A member asked (the connector keys their thread apart): only an owner's turn writes unapproved.
  const member = body.conversation.externalId !== ref
  const answer = await deps.send({
    botId: bot.id,
    verb: 'post',
    ref,
    args,
    turnFor: member ? 'someone_else' : (body.turnFor ?? 'owner')
  })
  if (answer.ok) {
    const target: unknown = answer.result.target
    const posted =
      typeof target === 'object' && target !== null && 'ref' in target ? target.ref : undefined
    return typeof posted === 'string' && posted
      ? { ok: true, value: { status: 'posted', messageId: posted } }
      : settled()
  }
  return PERMANENT.has(answer.refusal) ? hold(reasonOf(answer)) : retry(answer.refusal)
}
