// Settings › Bots: one computer's connectors, each with what its bots have of it.
import React from 'react'
import {
  accountConnectors,
  type BotConnector,
  botsLinkSummary,
  useBotConnectorAvailable
} from '@/components/bots/connectors/bot-connectors'
import { BotHostSignInNotice } from '@/components/bots/connectors/BotConnectorsHostNotice'
import {
  ConnectorPlanNotice,
  useConnectorPlanRow
} from '@/components/bots/connector-plan/ConnectorPlanNotice'
import { useGoogleHost } from '@/components/bots/google/google-connect-client'
import { slackWorkspaces } from '@/components/bots/slack/SlackWorkspacesSettings'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'
import type { BotSettingsComputer } from './bot-settings-computers'

function connectorSummary(
  id: BotConnector['id'],
  bots: readonly Bot[],
  googleConnected: boolean
): string {
  if (id === 'discord' || id === 'telegram' || id === 'lark') {
    return botsLinkSummary(bots, id)
  }
  const connected =
    id === 'linear'
      ? bots.some((bot) => bot.linear)
      : id === 'github'
        ? bots.some((bot) => bot.github)
        : id === 'google'
          ? googleConnected
          : slackWorkspaces(bots).length > 0
  if (connected) {
    return translate('settings.bots.slackConnected', 'Connected')
  }
  const empty: Partial<Record<BotConnector['id'], string>> = {
    linear: translate('settings.bots.noLinearBots', 'No bots on Linear yet'),
    github: translate('settings.bots.noGitHubBots', 'No bots on GitHub yet'),
    google: translate('settings.bots.googleNotConnected', 'Not connected yet')
  }
  return empty[id] ?? translate('settings.bots.noSlackWorkspaces', 'No Slack workspaces yet')
}

/** Where people can reach one computer's bots, and why not when its server isn't signed in. */
export function ComputerConnectors({
  computer
}: {
  computer: BotSettingsComputer
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useHostBots(computer.hostId)
  const available = useBotConnectorAvailable(computer.hostId)
  const google = useGoogleHost(botHostTarget(computer.hostId))
  const googleConnected = google.status === 'ready' && google.google.accounts.length > 0
  // APIMes: GitHub's row says what its Studio subscription allows, where it isn't simply usable.
  const { access, planRow } = useConnectorPlanRow(computer.hostId)
  return (
    <section className="space-y-3">
      <SettingsSubsectionHeader
        title={t('settings.bots.connectors', 'Connectors')}
        description={
          computer.local
            ? t('settings.bots.connectorsDescription', 'Where people can reach your bots.')
            : t('settings.bots.connectorsOnHost', 'Where people can reach the bots on {{host}}.', {
                host: computer.name
              })
        }
      />
      {computer.local ? null : (
        <BotHostSignInNotice hostId={computer.hostId} host={computer.name} />
      )}
      <ConnectorPlanNotice hostId={computer.hostId} />
      <ul className="divide-y divide-border rounded-md border border-border">
        {accountConnectors(access)
          .filter((c) => (c.id !== 'telegram' && c.id !== 'lark') || available(c))
          .map((connector) => (
            <li
              key={connector.id}
              aria-disabled={!available(connector)}
              className="flex items-center gap-3 px-3 py-2.5 text-sm aria-disabled:text-muted-foreground"
            >
              <connector.Icon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{connector.label}</span>
              <span className="text-xs text-muted-foreground">
                {(connector.id === 'github' && planRow) ||
                  (available(connector)
                    ? connectorSummary(connector.id, bots, googleConnected)
                    : t('settings.bots.comingSoon', 'Coming soon'))}
              </span>
            </li>
          ))}
      </ul>
    </section>
  )
}
