import { botChatTreeRead } from '../bots/chat-tree/use-phone-bot-chat-tree'
import type { PhoneBot } from '../bots/core/host-bots-operations'
import { readHostMethodReply } from '../host-screen/sidebar-feed/host-sidebar-feed-operations'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { shareBotChats } from './share-bot-chats'

export async function readShareBot(client: RpcClient, bot: PhoneBot, signal?: AbortSignal) {
  const reply = await botChatTreeRead.request(client, { botId: bot.id }, { signal })
  const answer = readHostMethodReply(reply, botChatTreeRead.interpret)
  if (answer.kind !== 'answered') {
    throw new Error('Chat list unavailable')
  }
  return shareBotChats(answer.value, bot, Date.now())
}
