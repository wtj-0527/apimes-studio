import { ACCESS_REQUEST_TOKEN_PATTERN } from './connector-bot-access-contract'
import {
  parseConnectorLinkUrl,
  type ConnectorLinkDeepLink,
  type ConnectorLinkSource
} from './connectors/connector-return-link-url'
import { CONNECTOR_SOURCES, type ConnectorSource } from './connectors/external-conversation-link'
import { ACCOUNT_INVITE_TOKEN } from './apimes/account-email'
import { isOrcaUrlProtocol, orcaUrlScheme } from './branding/apimes-machine-names'

/** `orca://bot/<botId>?conversation=<source>:<externalId>`, the "Open in Orca" link on bot thread posts; bare `orca://bot/<botId>` opens the bot's Home. `&botItem=<n>` opens that item instead. */
export type BotDeepLink = {
  botId: string
  conversation?: { source: ConnectorSource; externalId: string }
  sessionId?: string
  /** A chat timeline item in `sessionId`. */
  itemId?: string
  /** A piece of the bot's tracked work, by its number on the owner's computer (`&botItem=<n>`). */
  botItem?: number
}

export { parseConnectorLinkUrl, type ConnectorLinkDeepLink, type ConnectorLinkSource }

/** `orca://bot/access-request?t=<token>`, the owner's "Review in Orca" on a request for access to a bot. */
export type BotAccessRequestDeepLink = { token: string }

/** `orca://bot/invite?t=<token>`, the button on an invite email's page. Never log the token. */
export type BotInviteDeepLink = { token: string }

/** `orca://<slack|teams>/connect?p=<sealed>`, "Link Orca account" there: whom it was made for, which only the cloud reads. */
export type AccountLinkDeepLink = { source: 'slack' | 'teams'; pressed: string }

/** A pulled bot link: main focused its terminal, the renderer opens its chat, or it is gone. */
export type BotDeepLinkOutcome =
  | { kind: 'chat'; workspaceId: string; sessionId: string; itemId?: string }
  // `conversation`: this computer has no chat for the link's thread, so it may be another computer's bot.
  | { kind: 'home'; botId: string; conversation?: BotDeepLink['conversation'] }
  | { kind: 'missing' }
  | ({ kind: 'connector-link' } & ConnectorLinkDeepLink)
  | ({ kind: 'access-request' } & BotAccessRequestDeepLink)
  | ({ kind: 'invite' } & BotInviteDeepLink)
  | ({ kind: 'account-link' } & AccountLinkDeepLink)
  | { kind: 'bot-share'; shareId: string }
  | { kind: 'bot-item'; botId: string; botItem: number }

const ACCESS_REQUEST_PATH = 'access-request'
const INVITE_PATH = 'invite'

const BOT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
// Matched exactly against stored links, never used as a path; bounded and printable only.
const EXTERNAL_ID_PATTERN = /^[\x21-\x7e]{1,512}$/
const BOT_ITEM_PATTERN = /^[1-9]\d{0,9}$/

function isConnectorSource(value: string): value is ConnectorSource {
  return CONNECTOR_SOURCES.some((source) => source === value)
}

export function parseBotDeepLink(value: string): BotDeepLink | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (!isOrcaUrlProtocol(url.protocol) || url.host !== 'bot') {
    return null
  }
  const botId = url.pathname.match(/^\/([^/]+)\/?$/)?.[1]
  if (
    !botId ||
    !BOT_ID_PATTERN.test(botId) ||
    botId === ACCESS_REQUEST_PATH ||
    botId === INVITE_PATH
  ) {
    return null
  }
  const botItemParam = url.searchParams.get('botItem')
  if (botItemParam !== null && !BOT_ITEM_PATTERN.test(botItemParam)) {
    return null
  }
  const botItem = botItemParam === null ? {} : { botItem: Number(botItemParam) }
  const conversation = url.searchParams.get('conversation')
  if (conversation === null) {
    return { botId, ...botItem }
  }
  const separator = conversation.indexOf(':')
  const source = conversation.slice(0, separator)
  const externalId = conversation.slice(separator + 1)
  if (separator === -1 || !isConnectorSource(source) || !EXTERNAL_ID_PATTERN.test(externalId)) {
    return null
  }
  const sessionId = url.searchParams.get('session')
  const itemId = url.searchParams.get('item')
  if (
    (sessionId !== null && !BOT_ID_PATTERN.test(sessionId)) ||
    (itemId !== null && (!sessionId || !EXTERNAL_ID_PATTERN.test(itemId) || itemId.length > 128))
  ) {
    return null
  }
  return {
    botId,
    conversation: { source, externalId },
    ...(sessionId ? { sessionId } : {}),
    ...(itemId ? { itemId } : {}),
    ...botItem
  }
}

export function formatBotDeepLink({
  botId,
  conversation,
  sessionId,
  itemId,
  botItem
}: BotDeepLink): string {
  const url = new URL(`${orcaUrlScheme()}://bot/${botId}`)
  if (conversation) {
    url.searchParams.set('conversation', `${conversation.source}:${conversation.externalId}`)
    if (sessionId) {
      url.searchParams.set('session', sessionId)
      if (itemId) {
        url.searchParams.set('item', itemId)
      }
    }
  }
  if (botItem !== undefined) {
    url.searchParams.set('botItem', String(botItem))
  }
  return url.toString()
}

function parseBotTokenLink(value: string, path: string, pattern: RegExp): { token: string } | null {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (!isOrcaUrlProtocol(url.protocol) || url.host !== 'bot' || url.pathname !== `/${path}`) {
    return null
  }
  const token = url.searchParams.get('t')
  return token !== null && pattern.test(token) ? { token } : null
}

export function parseBotAccessRequestDeepLink(value: string): BotAccessRequestDeepLink | null {
  return parseBotTokenLink(value, ACCESS_REQUEST_PATH, ACCESS_REQUEST_TOKEN_PATTERN)
}

export function parseBotInviteDeepLink(value: string): BotInviteDeepLink | null {
  return parseBotTokenLink(value, INVITE_PATH, ACCOUNT_INVITE_TOKEN)
}

export function formatBotInviteDeepLink({ token }: BotInviteDeepLink): string {
  return `${orcaUrlScheme()}://bot/${INVITE_PATH}?t=${encodeURIComponent(token)}`
}

export function formatBotAccessRequestDeepLink({ token }: BotAccessRequestDeepLink): string {
  return `${orcaUrlScheme()}://bot/${ACCESS_REQUEST_PATH}?t=${encodeURIComponent(token)}`
}

const PRESSED_PATTERN = /^[A-Za-z0-9_-]{1,1024}$/

export function parseAccountLinkDeepLink(value: string): AccountLinkDeepLink | null {
  const url = URL.parse(value.trim())
  const source = url?.host
  const pressed = url?.searchParams.get('p')
  return url &&
    isOrcaUrlProtocol(url.protocol) &&
    (source === 'slack' || source === 'teams') &&
    /^\/connect\/?$/.test(url.pathname) &&
    pressed &&
    PRESSED_PATTERN.test(pressed)
    ? { source, pressed }
    : null
}

export function formatAccountLinkDeepLink({ source, pressed }: AccountLinkDeepLink): string {
  return `${orcaUrlScheme()}://${source}/connect?p=${pressed}`
}
