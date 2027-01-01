import type { AgentListRow } from '../agents/agent-list-rows'
import type { BotFaceState } from '../bots/avatars/BotFace'
import { hostBotsKey } from '../bots/core/host-bots-read'
import type { HomeBotRow } from './bots/home-bot-rows'

export type FeedReply =
  | { key: string; bot: HomeBotRow; agent?: undefined; chat?: AgentListRow }
  | { key: string; bot?: undefined; agent: AgentListRow }

// Direct and relayed bots already use bestHomeRoutes. A share can also arrive via two paired hosts.
export function feedBots(rows: readonly HomeBotRow[], scope: string | null) {
  const unique = new Map<string, HomeBotRow>()
  for (const row of rows) {
    if (scope && row.pairedHostId !== scope) {
      continue
    }
    const key = row.kind === 'shared' ? row.placeKey : row.key
    if (!unique.has(key) || unique.get(key)?.offline) {
      unique.set(key, row)
    }
  }
  return [...unique.values()]
}

// The bot count includes its chats. Match within the route, since two computers can reuse a bot id.
export function feedReplies(
  bots: readonly HomeBotRow[],
  waiting: readonly AgentListRow[],
  routes: readonly { key: string; installationId?: string }[]
) {
  const computers = new Map(routes.map((r) => [r.key, r.installationId ?? r.key]))
  const identity = (route: string, id: string) =>
    JSON.stringify([computers.get(route) ?? route, id])
  const botOf = ({ hostId, entry }: AgentListRow) =>
    entry.bot && byRoute.get(identity(hostBotsKey(hostId, entry.executionHost?.id), entry.bot.id))
  const replies = new Map<string, FeedReply>()
  const byRoute = new Map<string, HomeBotRow>()
  for (const bot of bots) {
    if (bot.offline) {
      continue
    }
    if (bot.kind === 'bot') {
      byRoute.set(identity(bot.computerKey, bot.bot.id), bot)
    }
    if (bot.needsYou > 0) {
      replies.set(bot.key, { key: bot.key, bot })
    }
  }
  for (const agent of waiting) {
    if (agent.stale || agent.offline) {
      continue
    }
    const { executionHost } = agent.entry
    const owner = botOf(agent)
    if (owner) {
      const previous = replies.get(owner.key)
      if (!previous?.bot || !previous.chat || previous.chat.timeAt < agent.timeAt) {
        replies.set(owner.key, { key: owner.key, bot: owner, chat: agent })
      }
    } else {
      const key = `agent:${identity(hostBotsKey(agent.hostId, executionHost?.id), agent.entry.agent.paneKey)}`
      replies.set(key, { key, agent })
    }
  }
  return {
    rows: [...replies.values()],
    askingKeys: new Set(replies.keys()),
    /** The listed bot whose chat this is. */
    botKeyOf: (agent: AgentListRow) => botOf(agent)?.key
  }
}

export function botFaceState(row: HomeBotRow, askingKeys: ReadonlySet<string>): BotFaceState {
  if (row.offline) {
    return 'asleep'
  }
  if (askingKeys.has(row.key) || row.dot === 'permission') {
    return 'ask'
  }
  if (row.kind === 'bot' && row.bot.paused) {
    return 'asleep'
  }
  if (row.dot === 'working') {
    return 'work'
  }
  return row.unread ? 'new' : 'idle'
}
