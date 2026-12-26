import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { botPausedSentence } from '../../shared/connectors/connector-failure-copy'
import { capAnswer } from '../connector-cloud/connector-snapshot'
import { localReplyText } from '../external-conversations/local-connector-replies'
import { clipIMessage } from '../imessage/imessage-prompt'
import { postLarkPromptCard, retireLarkPrompts } from '../lark/lark-prompt-delivery'
import type { LarkRestClient } from '../lark/lark-rest-client'
import { parseTelegramConversationExternalId } from '../telegram/telegram-addressing'
import { postTelegramPrompt, retireTelegramPrompts } from '../telegram/telegram-prompt-format'
import type { TelegramBotApiClient } from '../telegram/telegram-bot-api'
import type { TelegramStateStore } from '../telegram/telegram-state-store'
import {
  orcaCallbackReceivedPage,
  orcaCallbackSuccessPage,
  orcaCloudCallbackOutcome
} from '../orca-profiles/cloud-auth/profile-cloud-callback-page'
import { errorResponse } from '../runtime/rpc/responses/rpc-response'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('APIMes Studio copy that skips i18n', () => {
  it('the sign-in tabs name APIMes, never Orca', () => {
    const pages = [
      orcaCallbackReceivedPage(),
      orcaCallbackSuccessPage('Signed in to Linear'),
      orcaCloudCallbackOutcome({ status: 'connected' }),
      orcaCloudCallbackOutcome({ status: 'cancelled' }),
      orcaCloudCallbackOutcome({ status: 'failed', error: 'code expired' })
    ].join('\n')
    expect(pages).not.toMatch(/Orca/)
    expect(orcaCloudCallbackOutcome({ status: 'connected' })).toContain(
      '<h1>Signed in to APIMes</h1>'
    )
    expect(orcaCloudCallbackOutcome({ status: 'cancelled' })).toContain(
      'APIMes stopped waiting for this sign-in. Return to APIMes to sign in again.'
    )
  })

  it('brands assembled error text without rewriting RPC identifiers or recovery data', () => {
    const data = { plugin: 'orca/worker', path: '/usr/bin/orca' }
    const result = errorResponse(
      'probe',
      { runtimeId: 'r' },
      'runtime_error',
      ['Update Or', 'ca on this host.'].join(''),
      data
    )
    expect(result.error).toEqual({
      code: 'runtime_error',
      message: 'Update APIMes on this host.',
      data: { plugin: 'orca/worker', path: '/usr/bin/orca' }
    })
  })

  it('runtime RPC errors reach the phone, web and CLI rebranded', () => {
    const meta = { runtimeId: 'r' }
    expect(
      errorResponse('1', meta, 'runtime_unsupported', 'Update Orca on this host.').error
    ).toEqual({
      code: 'runtime_unsupported',
      message: 'Update APIMes on this host.'
    })
  })
})

describe('words the desktop sends straight to a chat app', () => {
  // People and agents wrote "Orca" here; only the app's own words may change.
  const theirs = 'Merge the Orca branch?'
  const options = [{ id: 'yes', label: 'Orca plan' }]
  const unsupported = { kind: 'unsupported', promptId: 'p', text: theirs } as const

  it('Telegram prompts and their retired cards name APIMes', async () => {
    const sent: string[] = []
    const send = async ({ text }: { text: string }) => {
      sent.push(text)
      return { message_id: 7 }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: prompts only send and edit.
    const client = { sendMessage: send, editMessageText: send } as unknown as TelegramBotApiClient
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a posted prompt only notes its message.
    const store = { addMessageToThread: async () => {} } as unknown as TelegramStateStore
    const group = parseTelegramConversationExternalId('telegram:100001001:-100500:chain:1')!
    const dm = parseTelegramConversationExternalId('telegram:100001001:500009:dm')!
    const asked = { kind: 'question', promptId: 'p', question: theirs, options } as const
    await postTelegramPrompt(client, store, group, 'e', { ...asked, raisedBy: 'orca' })
    await postTelegramPrompt(client, store, dm, 'e', unsupported)
    const card = await postTelegramPrompt(client, store, dm, 'e', asked)
    await retireTelegramPrompts(client, [card!], { kind: 'answered', answeredWith: 'Orca plan' })
    await retireTelegramPrompts(client, [card!], { kind: 'answered' })
    expect(sent).toEqual([
      'Needs attention in APIMes.',
      `${theirs}\n\nAnswer in APIMes to continue.`,
      theirs,
      `${theirs}\n\n✓ Selected: Orca plan in APIMes`,
      `${theirs}\n\n✓ Answered in APIMes`
    ])
  })

  it('Feishu / Lark cards name APIMes in every language', async () => {
    const sent: string[] = []
    let refuse = false
    const send = async ({ msgType, content }: { msgType: string; content: unknown }) => {
      if (refuse && msgType === 'interactive') {
        throw new Error('refused')
      }
      sent.push(JSON.stringify(content))
      return { messageId: 'om_1' }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: prompts only send, reply and patch.
    const client = {
      sendMessage: send,
      replyMessage: send,
      patchCardMessage: async (_id: string, card: unknown) => sent.push(JSON.stringify(card))
    } as unknown as LarkRestClient
    const target = {
      appId: 'cli_a1b2c3d4e5f60001',
      botName: 'Scout',
      chatId: 'oc_team',
      receiveIdType: 'chat_id',
      isGroup: true
    } as const
    const post = (prompt: Parameters<typeof postLarkPromptCard>[3]) =>
      postLarkPromptCard(client, target, 'ext_1', prompt, new Set())
    await post({ ...unsupported, raisedBy: 'orca' })
    await post(unsupported)
    const asked = { kind: 'question', promptId: 'p', question: 'Which?', options } as const
    const card = await post(asked)
    await retireLarkPrompts(client, [card!], { kind: 'answered' })
    refuse = true
    await post({ ...asked, header: theirs })
    const [masked, open, , retired, fallback] = sent
    expect(masked).toContain('Needs attention in APIMes.')
    expect(masked).toContain('需要在 APIMes 中处理。')
    expect(open).toContain(theirs)
    expect(open).toContain('続けるには APIMes で回答してください。')
    expect(retired).toContain('已在 APIMes 中回答')
    expect(fallback).toContain(`${theirs}: please answer in APIMes.`)
    expect([masked, open?.replaceAll(theirs, ''), retired].join()).not.toMatch(/Orca/)
  })

  it('iMessage, cut answers and failures name APIMes', () => {
    const long = 'Orca '.repeat(1_000)
    const clipped = clipIMessage(long)
    expect(clipped.startsWith(long.slice(0, 4_050))).toBe(true)
    expect(clipped.endsWith('… Open APIMes for the rest.')).toBe(true)
    expect(Buffer.byteLength(clipped)).toBeLessThanOrEqual(4_096)
    const cut = capAnswer(long, 1_000)
    expect(cut).toContain('Orca Orca')
    expect(cut.endsWith('_… cut short here. The full answer is in APIMes._')).toBe(true)
    expect(botPausedSentence('Orca helper', true)).toBe(
      'Orca helper is paused. Turn it back on in APIMes.'
    )
    const fill = { answerDeliveryId: 'd', filledAt: 1 }
    const failed = {
      ...fill,
      outcome: 'failed',
      failure: { category: 'model_unavailable' }
    } as const
    expect(localReplyText(failed)).toBe(
      'The agent can’t use this chat’s model, so APIMes stopped. The bot’s owner can pick another model in APIMes.'
    )
    expect(localReplyText({ ...fill, outcome: 'answered', prose: theirs })).toBe(theirs)
  })
})
