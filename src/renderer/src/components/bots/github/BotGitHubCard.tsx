import React from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/lib/confirmation/confirmation-dialog-context'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { useTranslate } from '@/i18n/use-translate'
import { readBots, setBotConnection, updateBot } from '@/lib/bot-catalog'
import {
  type BotGitHubView,
  readBotGitHub,
  useBotGitHub,
  awaitGitHubChange
} from '@/lib/bot-github-state'
import { useMaySetBotConnection } from '@/lib/bot-host-status'
import { isSameBot } from '@/lib/bot-hosts'
import { botMemberKey, botMembersFrom, type Bot } from '../../../../../shared/bot-types'
import { botErrorMessage } from '../core/bot-presentation'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { BotConnectorRow } from '../connectors/BotConnectorRow'
import type { BotConnectorTitle } from '../connectors/bot-connector-titles'
import {
  type ConnectorGitHubInstallation,
  gitHubUserFor
} from '../../../../../shared/connector-bot-github-contract'
import { connectorAddAccessLabel } from '../connectors/bot-connectors'
import { useGitHubWhoCanAsk } from './use-github-who-can-ask'
import { type BotWhoCanAskService, BotWhoCanAskList } from '../access/BotWhoCanAskList'
import { gitHubCardFace, gitHubInstallationFace, type GitHubCardFace } from './bot-github-card-face'
import { Button } from '@/components/ui/button'
import { revealGitHubSettings } from './github-settings-target'
import { gitHubEventName, gitHubGlobalFirstMessage } from './bot-github-copy'
import { GitHubAskSection } from './GitHubAskSection'
import { GitHubBotRepositories } from './GitHubBotRepositories'
import { GitHubTakeOver } from './GitHubTakeOver'
import { GITHUB_INSTALL_FOLLOW } from '@/lib/bot-github-install-record'
import { openConnectorPageByDefault } from '@/lib/connector-page-browser-open'
import { gitHubMissingEvents } from '#shared/apimes/github-missing-events'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { connectorPlanConnectedStatus } from '../connector-plan/connector-plan-copy'
import { ConnectorPlanNotice } from '../connector-plan/ConnectorPlanNotice'
import { BotGitHubWriteApproval } from './BotGitHubWriteApproval'

/** One GitHub row's state and its people, for the row and for Who can ask. */
export function useGitHubCard(
  bot: Bot,
  installation: ConnectorGitHubInstallation | undefined
): {
  view: BotGitHubView
  face: GitHubCardFace
  people: BotWhoCanAskService
} {
  const view = useBotGitHub(bot.hostId)
  const login =
    view.status === 'ready' && installation
      ? gitHubUserFor(view.github, installation.installationId)?.login
      : null
  const hostName = useBotHostLabel(bot.hostId)
  const face =
    installation && login
      ? gitHubInstallationFace(installation, login)
      : gitHubCardFace(view, hostName)
  const people = useGitHubWhoCanAsk(bot, face.ready, installation?.installationId)
  return { view, face, people }
}

/**
 * Settings › Bots › Connectors › one GitHub org: where the bot answers there, how to ask it, and its
 * GitHub people there with access. No installation: GitHub as a whole, until it is linked and installed.
 */
export function BotGitHubCard({
  bot,
  installation,
  title,
  defaultOpen
}: {
  bot: Bot
  installation?: ConnectorGitHubInstallation
  /** The row's title from the bot's connector list; see botConnectorTitles. */
  title?: BotConnectorTitle
  defaultOpen?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const { view, face, people } = useGitHubCard(bot, installation)
  // Setting GitHub up signs in as the owner.
  const teammate = Boolean(bot.shareViewer)
  const mayRemove = useMaySetBotConnection(bot)

  const readRemoval = () => {
    const current = readBots().find((entry) => isSameBot(entry, bot)) ?? bot
    const before = current.github?.removedInstallationIds ?? []
    const removed = [...before, ...(installation ? [installation.installationId] : [])]
    const latest = readBotGitHub(bot.hostId)
    const ready = latest.status === 'ready' ? latest : view
    const shown = ready.status === 'ready' ? ready.github.installations : []
    // The last org takes GitHub off the bot, as removing GitHub did before orgs had rows.
    const partial =
      Boolean(installation) && shown.some((entry) => !removed.includes(entry.installationId))
    const gone = !current.github || (installation && before.includes(installation.installationId))
    return { gone, members: current.members, removed, partial }
  }

  const remove = async (): Promise<void> => {
    const asked = readRemoval()
    const confirmed = await confirm({
      title: t('bots.slack.connection.removeFromTitle', 'Remove {{name}} from {{place}}?', {
        name: bot.name,
        place: face.place
      }),
      description:
        installation && asked.partial
          ? t(
              'bots.github.connection.removeOrgNote',
              'People in {{org}} can no longer ask it on GitHub, and its GitHub people there are cleared. The Orca app stays installed there.',
              { org: installation.accountLogin }
            )
          : teammate
            ? t(
                'bots.github.connection.removeLastNote',
                'People can no longer ask it on GitHub, and its GitHub people are cleared. Only the owner can bring GitHub back.'
              )
            : t(
                'bots.github.connection.removeNote',
                'People can no longer ask it on GitHub, and its GitHub people are cleared. The Orca app stays installed.'
              ),
      confirmLabel: t('bots.github.connection.removeConfirm', 'Remove'),
      confirmVariant: 'destructive',
      ignoresOpeningGesture: 'buttons'
    })
    if (!confirmed) {
      return
    }
    const { gone, members, removed, partial } = readRemoval()
    // Someone removed it meanwhile; saving here could bring GitHub back.
    if (gone) {
      return
    }
    // The other orgs changed meanwhile, so the text shown no longer says what this removes.
    if (asked.partial !== partial) {
      return remove()
    }
    if (teammate) {
      if (installation) {
        const org = { source: 'github' as const, id: installation.installationId, on: false }
        await setBotConnection(bot, org).catch((error: unknown) =>
          toast.error(botErrorMessage(error))
        )
      }
      return
    }
    // Only who leaves: the whole list would let back in people taken off elsewhere meanwhile.
    const gitHubPeople = botMembersFrom(members, 'github')
    await updateBot(
      bot,
      partial
        ? {
            github: { ...bot.github, removedInstallationIds: removed },
            removeMembers: gitHubPeople
              .filter((member) => member.workspaceId === installation?.installationId)
              .map(botMemberKey)
          }
        : {
            github: null,
            // Each person once, for every org: a row per org can pass the host's limit on keys.
            removeMembers: [...new Set(gitHubPeople.map((member) => member.id))].map((id) => ({
              id,
              source: 'github'
            }))
          }
    ).catch((error: unknown) => toast.error(botErrorMessage(error)))
  }

  // APIMes: paused or held back by the host's Studio subscription, with its one step in the open row.
  const access = useConnectorAccess(bot.hostId)
  const planStatus = isApimesForkActive() ? connectorPlanConnectedStatus(access) : null
  // Signing in and installing happen once in Settings › Bots › GitHub account; until then this bot's
  // GitHub settings wait there, grayed.
  const notReady = view.status === 'ready' && !face.ready && !teammate
  const hostName = useBotHostLabel(bot.hostId)
  const notice = planStatus ? (
    <ConnectorPlanNotice hostId={bot.hostId} />
  ) : view.status === 'ready' && notReady ? (
    <p role="status" className="text-xs leading-5 text-muted-foreground">
      {gitHubGlobalFirstMessage(
        view.github.account
          ? {
              kind: 'install',
              login: view.github.account.login,
              requested: false,
              ipAllowListBlocked: view.github.ipAllowListBlocked === true
            }
          : { kind: 'connect' },
        hostName
      )}
      <Button variant="link" size="sm" onClick={() => revealGitHubSettings(bot.hostId)}>
        {t('bots.github.account.openSettings', 'Open GitHub settings')}
      </Button>
    </p>
  ) : null
  const approval = isApimesForkActive() && face.ready ? <BotGitHubWriteApproval bot={bot} /> : null
  const github = view.status === 'ready' ? view.github : null
  // More repositories or organizations are picked on GitHub's own page for the app.
  const addRepositories = (): void => {
    if (github) {
      void openConnectorPageByDefault('cloud', bot, github.installUrl).then((opened) => {
        if (opened) {
          awaitGitHubChange(bot.hostId, undefined, GITHUB_INSTALL_FOLLOW)
        }
      })
    }
  }
  const missing = gitHubMissingEvents(installation)
  const lead =
    notice ??
    (github && !teammate && missing.length > 0 ? (
      <p role="status" className="text-xs leading-5 text-muted-foreground">
        {t(
          'bots.github.permission.needed',
          'These events need a new permission: {{events}}. Agree to it on GitHub, and they start working.',
          { events: missing.map(gitHubEventName).join(t('bots.github.permission.and', ', ')) }
        )}{' '}
        <Button variant="link" size="inlineText" onClick={addRepositories}>
          {t('bots.github.permission.open', 'Open GitHub')}
        </Button>
      </p>
    ) : null)
  return (
    <BotConnectorRow
      connector={{ id: 'github', Icon: GitHubIcon }}
      name={title ?? 'GitHub'}
      description={face.description}
      status={face.status ?? planStatus}
      lead={lead}
      checking={view.status === 'loading'}
      bot={bot}
      howToAsk=""
      people={people}
      defaultOpen={defaultOpen}
      add={
        github && face.ready && !teammate
          ? { label: connectorAddAccessLabel('github'), onClick: addRepositories }
          : null
      }
      body={
        <fieldset
          disabled={notReady}
          aria-disabled={notReady}
          className="min-w-0 disabled:pointer-events-none disabled:opacity-50"
        >
          {github ? <GitHubAskSection bot={bot} github={github} /> : null}
          {github?.repoScopes && installation ? (
            <GitHubBotRepositories bot={bot} installation={installation} />
          ) : null}
          <GitHubTakeOver bot={bot} />
          {approval ? <div className="mb-4">{approval}</div> : null}
          <BotWhoCanAskList bot={bot} service={people} />
        </fieldset>
      }
      remove={
        !mayRemove || (teammate && !installation)
          ? undefined
          : {
              label: t('bots.connector.removeFrom', 'Remove from {{place}}…', {
                place: face.place
              }),
              onSelect: () => void remove()
            }
      }
    />
  )
}
