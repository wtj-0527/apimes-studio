// The host's way to answer a GitHub conversation (bot-github-answer.ts): its link's bot and chat,
// the connector's actions, and the held writes' Needs you items.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { itemsWriter } from '../runtime/rpc/methods/bots/items/items-caller'
import type { ConnectorReplyBody } from '../connector-cloud/connector-replies'
import { foldConnectorReview } from '../connector-cloud/connector-replies'
import { answerGitHubThread } from './bot-github-answer'
import { runtimeActionSend, runtimeHeldActions } from './bot-held-actions-runtime'
import { noticeUnsentAnswer } from './bot-github-answer-notice'

export function runtimeGitHubAnswer(runtime: OrcaRuntimeService) {
  return (body: ConnectorReplyBody) =>
    body.conversation.source !== 'github'
      ? null
      : answerGitHubThread(
          {
            now: Date.now,
            chatOf: (conversation) => {
              const link = runtime.parts.bots.getExternalConversationSeam()?.linkOf(conversation)
              const botId = link?.bot?.botId
              const bot = runtime.parts.bots.records.enabled()
                ? runtime.parts.bots.records.list().find((b) => b.id === botId)
                : undefined
              if (!link || !bot) {
                return null
              }
              let writer: ReturnType<typeof itemsWriter> | null = null
              try {
                writer = itemsWriter(link.sessionId, { runtime })
              } catch {
                // Not the bot's own chat: nothing here can hold its words for approval.
              }
              return { bot, writer }
            },
            send: runtimeActionSend(runtime),
            hold: (writer, request, blocked) =>
              runtimeHeldActions(runtime).hold(writer, request, undefined, { blocked }),
            notice: (writer, unsent) =>
              noticeUnsentAnswer(runtime.parts.bots.botItems.store(), writer, unsent)
          },
          // Line notes have no place on an issue comment; they join its text.
          foldConnectorReview(body)
        ).catch((error: unknown) => {
          console.warn('[bots] a GitHub answer will be tried again', error)
          return {
            ok: false as const,
            status: null,
            error: 'connector_unavailable',
            retryAfterMs: null
          }
        })
}
