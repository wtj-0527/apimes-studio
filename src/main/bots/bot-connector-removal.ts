// A connector taken off the host's Orca account in Settings goes off every bot here too, with its wake rules.
import {
  botDiscordServers,
  botLinearWorkspaces,
  botMemberSource,
  type Bot
} from '../../shared/bot-types'
import type { BotHostUpdates } from '../../shared/rpc-contract/bots-params'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  hasAutomationSchedule,
  type AutomationEventTrigger
} from '../../shared/automation-event-triggers'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export type ConnectorGone =
  | { source: 'github' }
  | { source: 'linear'; workspaceId: string }
  | { source: 'discord'; guildId: string }

export type ConnectorRemovalDeps = {
  bots: {
    list: () => readonly Bot[]
    update: (botId: string, edit: (bot: Bot) => BotHostUpdates | null) => Promise<unknown>
  }
  automations: {
    list: () => readonly Automation[]
    setTriggers: (id: string, on: AutomationEventTrigger[]) => Promise<unknown>
    remove: (id: string) => Promise<unknown>
  }
}

export function runtimeConnectorRemoval(
  runtime: Pick<OrcaRuntimeService, 'parts'>
): ConnectorRemovalDeps {
  return {
    bots: {
      list: () => runtime.parts.bots.records.list(),
      update: (id, edit) => runtime.parts.bots.records.update(id, edit)
    },
    automations: {
      list: () => runtime.parts.commands.automations.listForScope().automations,
      setTriggers: (id, on) => runtime.parts.commands.automations.update(id, { on }),
      remove: (id) => runtime.parts.commands.automations.delete(id)
    }
  }
}

/** The bot's edit without the gone connector and its people there; null when it has none of it. */
export function botWithoutConnector(bot: Bot, gone: ConnectorGone): BotHostUpdates | null {
  switch (gone.source) {
    case 'github':
      return bot.github !== null || bot.members.some((m) => botMemberSource(m) === 'github')
        ? { github: null, members: bot.members.filter((m) => botMemberSource(m) !== 'github') }
        : null
    case 'linear': {
      const workspaces = botLinearWorkspaces(bot)
      const left = workspaces.filter((entry) => entry.workspaceId !== gone.workspaceId)
      return left.length === workspaces.length
        ? null
        : {
            linearWorkspaces: left,
            members: bot.members.filter(
              (m) => botMemberSource(m) !== 'linear' || m.workspaceId !== gone.workspaceId
            )
          }
    }
    case 'discord': {
      const servers = botDiscordServers(bot)
      const left = servers.filter((entry) => entry.guildId !== gone.guildId)
      return left.length === servers.length
        ? null
        : {
            discordServers: left,
            members: bot.members.filter(
              (m) => botMemberSource(m) !== 'discord' || m.workspaceId !== gone.guildId
            )
          }
    }
  }
}

/** The automation without the source's rules: 'remove' when nothing else would ever start it. */
export function withoutSourceRules(
  automation: Pick<Automation, 'on' | 'dtstart' | 'once'>,
  source: string
): AutomationEventTrigger[] | 'remove' | null {
  const on = automation.on ?? []
  const left = on.filter((trigger) => trigger.source !== source)
  if (left.length === on.length) {
    return null
  }
  const startsOtherwise = hasAutomationSchedule(automation) || automation.once?.by !== undefined
  return left.length === 0 && !startsOtherwise ? 'remove' : left
}

/**
 * Takes the gone connector off each bot on this host, then drops its wake rules from the
 * automations of every bot it no longer reaches. One failed write never stops the others.
 */
export async function removeConnectorFromBots(
  deps: ConnectorRemovalDeps,
  gone: ConnectorGone
): Promise<void> {
  const lost = new Set<string>()
  for (const { id } of deps.bots.list()) {
    try {
      await deps.bots.update(id, (bot) => {
        const updates = botWithoutConnector(bot, gone)
        if (updates && (gone.source !== 'linear' || updates.linearWorkspaces?.length === 0)) {
          lost.add(bot.id)
        }
        return updates
      })
    } catch (error) {
      if (!(error instanceof Error && error.message === 'bot_not_found')) {
        console.warn(`[bots] could not take ${gone.source} off a bot`, error)
      }
    }
  }
  // Discord has no wake rules; the host's GitHub link is gone for all its bots at once.
  if (gone.source === 'discord') {
    return
  }
  for (const automation of deps.automations.list()) {
    const botId = automation.bot?.botId
    if (!botId || (gone.source === 'linear' && !lost.has(botId))) {
      continue
    }
    const next = withoutSourceRules(automation, gone.source)
    try {
      if (next === 'remove') {
        await deps.automations.remove(automation.id)
      } else if (next) {
        await deps.automations.setTriggers(automation.id, next)
      }
    } catch (error) {
      console.warn(`[bots] could not drop an automation's ${gone.source} rules`, error)
    }
  }
}
