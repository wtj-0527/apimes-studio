import { CONNECTOR_TRIP_CANCELLED as CANCELLED } from './bot-connector-host-calls'
import { endDesktopGitHubReturn } from './connector-return-host'
import { tripOf, setConnectorTrip, IDLE } from './connector-connect-store'
import type { BotSlackResult } from '../../../shared/connector-bot-slack-contract'
// What a connect trip's link changes on the host: its linked accounts, and the source's own state.
import type { ConnectorConnectSource } from '../../../shared/connectors/connector-cloud-contract'
import type { ConnectorLinkedAccount } from '#shared/connectors/connector-connect-result'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { isSharedBotHost } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { refreshBotDiscord } from './bot-discord-state'
import { refreshBotGitHub } from './bot-github-state'
import { refreshBotLinear } from './bot-linear-state'
import { noteTeamsRefusal, refreshBotTeams } from './bot-teams-state'
import { refreshConnectorLinks } from './connector-links-state'

const REFRESH: Record<
  ConnectorConnectSource,
  (hostId: ExecutionHostId, link?: ConnectorLinkedAccount) => Promise<unknown>
> = {
  linear: (hostId) => Promise.all([refreshBotLinear(hostId), refreshConnectorLinks(hostId)]),
  github: (hostId) => Promise.all([refreshBotGitHub(hostId), refreshConnectorLinks(hostId)]),
  slack: (hostId) => refreshConnectorLinks(hostId),
  discord: (hostId) => Promise.all([refreshBotDiscord(hostId), refreshConnectorLinks(hostId)]),
  teams: (hostId, link) =>
    Promise.all([
      // The owner's list, which a teammate's window may not read.
      !isSharedBotHost(hostId) && refreshConnectorLinks(hostId),
      link?.teamsSetup && refreshBotTeams({ hostId, id: link.teamsSetup.botId })
    ])
}

export function refreshAfterConnectorConnect(
  source: ConnectorConnectSource,
  hostId: ExecutionHostId,
  link?: ConnectorLinkedAccount
): Promise<unknown> {
  return REFRESH[source](hostId, link)
}

export async function settle(
  hostId: ExecutionHostId,
  source: ConnectorConnectSource,
  request: number,
  result: BotSlackResult<ConnectorLinkedAccount>
): Promise<void> {
  const trip = tripOf(hostId, source)
  if (request !== trip.latest) {
    return
  }
  if (source === 'github') {
    endDesktopGitHubReturn(hostId)
  }
  if (!result.ok) {
    const error = result.error
    if (source === 'teams') {
      noteTeamsRefusal(hostId, error, trip.question)
    }
    setConnectorTrip(trip, error === CANCELLED ? IDLE : { status: 'failed', error })
    if (error === CANCELLED) {
      return
    }
  } else {
    await refreshAfterConnectorConnect(source, hostId, result.value)
    if (request !== trip.latest) {
      return
    }
    setConnectorTrip(trip, { status: 'linked', link: result.value })
  }
  if (source === 'github' && trip.owner === null) {
    const { revealGitHubSettings } = await import('@/components/bots/github/github-settings-target')
    if (request === trip.latest) {
      revealGitHubSettings(hostId)
    }
  }
}
