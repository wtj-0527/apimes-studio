// What a teammate's held messages to a shared agent show on the phone: the agent's chats with the new
// ones only its held messages name, each chat's latest held word, and a chat's held messages as sent
// rows until its host's own rows replace them.
import { agentJournalSubmissionKey } from '../../../../src/shared/agent-session/journal/agent-session-journal-item-key'
import {
  orderBotChats,
  type BotChatPerson,
  type BotChatTreeChat
} from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import { NO_HOME_CHAT_ID } from '../../../../src/shared/bots/chat-tree/bot-chat-tree-homes'
import {
  isSharedBotNewChatId,
  type SharedBotHeldView
} from '../../../../src/shared/bots/shared-with-me/shared-bot-hosts'
import type { MobileNativeChatInputLockReason } from '../../session/native-chat/MobileNativeChatView'
import type { MobileNativeChatPendingItem } from '../../session/native-chat/transcript/projection/mobile-native-chat-render-data'

/** A held message's word under it: still waiting, or refused and able to be sent again. */
export type SharedAgentHeldWord = { state: 'waiting' | 'not_sent'; clientMessageId: string }

/** The agent's chats, and a new chat for each placeholder its held messages name, in the regular chat order. */
export function sharedAgentChats(
  chats: readonly BotChatTreeChat[],
  held: readonly SharedBotHeldView[]
): BotChatTreeChat[] {
  const listed = new Set(chats.map((chat) => chat.chatId))
  const started = new Map<string, BotChatTreeChat>()
  for (const message of held) {
    if (
      listed.has(message.sessionId) ||
      !isSharedBotNewChatId(message.sessionId) ||
      message.state === 'delivered'
    ) {
      continue
    }
    const shown = started.get(message.sessionId)
    started.set(message.sessionId, {
      chatId: message.sessionId,
      title: '',
      origin: 'side',
      live: 'idle',
      lastActiveAt: Math.max(shown?.lastActiveAt ?? 0, message.sentAt),
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    })
  }
  return orderBotChats([...started.values(), ...chats])
}

/** One person's chats with the agent; `unsaid` where its host is too old to say whose a chat is. */
export type SharedAgentChatGroup = {
  whose: 'viewer' | 'owner' | 'teammate' | 'unsaid'
  /** A teammate's account, and their name. */
  person?: BotChatPerson
  chats: BotChatTreeChat[]
}

/** The agent's chats by whose they are: the viewer's, the owner's, then each teammate's. The host
 *  stamps every chat but the owner's with its person, the viewer's Home always among them. */
export function sharedAgentChatGroups(
  chats: readonly BotChatTreeChat[],
  accountId: string | undefined
): SharedAgentChatGroup[] {
  const self = chats.find((chat) => chat.origin === 'home')?.person?.accountId
  const viewer: SharedAgentChatGroup = { whose: 'viewer', chats: [] }
  const rest: SharedAgentChatGroup = { whose: self ? 'owner' : 'unsaid', chats: [] }
  const teammates = new Map<string, SharedAgentChatGroup>()
  for (const chat of chats) {
    const { person } = chat
    if (
      chat.origin === 'home' ||
      isSharedBotNewChatId(chat.chatId) ||
      (person && person.accountId === (self ?? accountId))
    ) {
      viewer.chats.push(chat)
    } else if (person) {
      const group = teammates.get(person.accountId) ?? { whose: 'teammate', person, chats: [] }
      group.chats.push(chat)
      teammates.set(person.accountId, group)
    } else {
      rest.chats.push(chat)
    }
  }
  return [viewer, rest, ...teammates.values()].filter((group) => group.chats.length > 0)
}

/** Nobody has written yet: the host lists only the viewer's Home, not made until it opens. */
export function sharedAgentChatsEmpty(chats: readonly BotChatTreeChat[]): boolean {
  return chats.every((chat) => chat.chatId === NO_HOME_CHAT_ID && chat.live === 'idle')
}

/** A chat's latest held message that hasn't landed, and its text, for the chat's row. */
export function sharedAgentChatHeld(
  held: readonly SharedBotHeldView[],
  chatId: string
): (SharedAgentHeldWord & { text: string }) | null {
  const last = held.findLast(
    (message) => message.sessionId === chatId && message.state !== 'delivered'
  )
  return last && last.state !== 'delivered'
    ? { state: last.state, clientMessageId: last.clientMessageId, text: last.text }
    : null
}

/** One chat's held messages drawn as sent rows, each with its word; a delivered one draws nothing,
 *  its host's row standing for it. A new chat's placeholder has nothing on its host to read. */
export function sharedAgentChatTranscriptHeld(
  held: readonly SharedBotHeldView[],
  sessionId: string
): {
  pending: MobileNativeChatPendingItem[]
  words: ReadonlyMap<string, SharedAgentHeldWord>
  readable: boolean
} {
  const shown = held.filter(
    (message) => message.sessionId === sessionId && message.state !== 'delivered'
  )
  const words = new Map<string, SharedAgentHeldWord>()
  const pending = shown.map((message) => {
    const id = agentJournalSubmissionKey(message.clientMessageId)
    if (message.state !== 'delivered') {
      words.set(id, { state: message.state, clientMessageId: message.clientMessageId })
    }
    return { id, text: message.text, sentAt: message.sentAt }
  })
  return { pending, words, readable: !isSharedBotNewChatId(sessionId) }
}

/** A shared chat's composer while its host is away: open when the agent holds sends, else gone, never
 *  queued as a paired server's chat is (that queue is the paired computer's, not the host's). */
export function sharedAgentChatInputLock(
  live: boolean,
  holds: boolean
): MobileNativeChatInputLockReason | null {
  return live || holds ? null : 'unreachable'
}
