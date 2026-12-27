import React from 'react'
import { Button } from '@/components/ui/button'
import { revealGitHubSettings } from './github-settings-target'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/lib/confirmation/confirmation-dialog-context'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { awaitGitHubChange, type BotGitHubView, useBotGitHub } from '@/lib/bot-github-state'
import { botMemberSource, type Bot } from '../../../../../shared/bot-types'
import { botErrorMessage } from '../core/bot-presentation'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { BotConnectorRow } from '../connectors/BotConnectorRow'
import type { BotConnectorTitle } from '../connectors/bot-connector-titles'
import { gitHubEventName, gitHubGlobalFirstMessage } from './bot-github-copy'
import { BotWhoCanAskList } from '../access/BotWhoCanAskList'
import { connectorAddAccessLabel } from '../connectors/bot-connectors'
import { GitHubAskSection } from './GitHubAskSection'
import { GitHubBotRepositories } from './GitHubBotRepositories'
import { GitHubTakeOver } from './GitHubTakeOver'
import { GITHUB_INSTALL_FOLLOW } from '@/lib/bot-github-install-record'
import { openConnectorPageByDefault } from '@/lib/connector-page-browser-open'
import {
  type ConnectorGitHubInstallation,
  gitHubLoginFor
} from '../../../../../shared/connector-bot-github-contract'
import { gitHubMissingEvents } from '../../../../../shared/apimes/github-missing-events'
import { useGitHubWhoCanAsk } from './use-github-who-can-ask'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { connectorPlanConnectedStatus } from '../connector-plan/connector-plan-copy'
import { ConnectorPlanNotice } from '../connector-plan/ConnectorPlanNotice'
import type { BotWhoCanAskService } from '../access/BotWhoCanAskList'
import { gitHubCardFace, gitHubInstallationFace, type GitHubCardFace } from './bot-github-card-face'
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
      ? gitHubLoginFor(view.github, installation.installationId)
      : null
  const hostName = useBotHostLabel(bot.hostId)
  const face =
    installation && login
      ? gitHubInstallationFace(installation, login)
      : gitHubCardFace(view, hostName)
  const people = useGitHubWhoCanAsk(bot.hostId, face.ready, installation?.installationId)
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

  const remove = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('bots.slack.connection.removeFromTitle', 'Remove {{name}} from {{place}}?', {
        name: bot.name,
        place: face.place
      }),
      description: t(
        'bots.github.connection.removeNote',
        'People can no longer ask it on GitHub, and its GitHub people are cleared. The Orca app stays installed.'
      ),
      confirmLabel: t('bots.github.connection.removeConfirm', 'Remove'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return
    }
    const shown = view.status === 'ready' ? view.github.installations : []
    const removed = [
      ...(bot.github?.removedInstallationIds ?? []),
      ...(installation ? [installation.installationId] : [])
    ]
    const left = shown.filter((entry) => !removed.includes(entry.installationId))
    // The last org takes GitHub off the bot, as removing GitHub did before orgs had rows.
    await updateBot(
      bot,
      installation && left.length > 0
        ? {
            github: { ...bot.github, removedInstallationIds: removed },
            members: bot.members.filter(
              (member) =>
                botMemberSource(member) !== 'github' ||
                member.workspaceId !== installation.installationId
            )
          }
        : {
            github: null,
            members: bot.members.filter((member) => botMemberSource(member) !== 'github')
          }
    ).catch((error: unknown) => toast.error(botErrorMessage(error)))
  }

  // APIMes: paused or held back by the host's Studio subscription, with its one step in the open row.
  const access = useConnectorAccess(bot.hostId)
  const planStatus = isApimesForkActive() ? connectorPlanConnectedStatus(access) : null
  // Signing in and installing happen once in Settings › Bots › GitHub account; until then this bot's
  // GitHub settings wait there, grayed.
  const notReady = view.status === 'ready' && !face.ready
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
    (github && missing.length > 0 ? (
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
        github && face.ready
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
      remove={{
        label: t('bots.connector.removeFrom', 'Remove from {{place}}…', {
          place: face.place
        }),
        onSelect: () => void remove()
      }}
    />
  )
}
