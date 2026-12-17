import React from 'react'
import { Button } from '@/components/ui/button'
import { revealGitHubSettings } from './github-settings-target'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { type BotGitHubView, useBotGitHub } from '@/lib/bot-github-state'
import { botMemberSource, type Bot } from '../../../../../shared/bot-types'
import { botErrorMessage } from '../bot-presentation'
import { useBotHostLabel } from '../use-bot-host-label'
import { BotConnectorRow } from '../BotConnectorRow'
import type { BotConnectorTitle } from '../bot-connector-titles'
import { gitHubGlobalFirstMessage, gitHubHowToAsk } from './bot-github-copy'
import {
  type ConnectorGitHubInstallation,
  gitHubLoginFor
} from '../../../../../shared/connector-bot-github-contract'
import { useGitHubWhoCanAsk } from './use-github-who-can-ask'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { connectorPlanConnectedStatus } from '../connector-plan/connector-plan-copy'
import { ConnectorPlanNotice } from '../connector-plan/ConnectorPlanNotice'
import type { BotWhoCanAskService } from '../BotWhoCanAskList'
import { gitHubCardFace, gitHubInstallationFace, type GitHubCardFace } from './bot-github-card-face'
import { BotGitHubWriteApproval } from './BotGitHubWriteApproval'

export { gitHubCardFace }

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
            github: { removedInstallationIds: removed },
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
  // Signing in and installing happen once in Settings › Integrations › GitHub; until then this bot's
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
  return (
    <BotConnectorRow
      connector={{ id: 'github', Icon: GitHubIcon }}
      name={title ?? 'GitHub'}
      description={face.description}
      status={face.status ?? planStatus}
      lead={
        notice || approval ? (
          <div className="space-y-2">
            {notice}
            {approval}
          </div>
        ) : null
      }
      checking={view.status === 'loading'}
      disabled={notReady}
      bot={bot}
      howToAsk={gitHubHowToAsk(
        bot,
        view.status === 'ready' ? view.github.commentCommand : undefined
      )}
      people={people}
      defaultOpen={defaultOpen}
      remove={{
        label: t('bots.connector.removeFrom', 'Remove from {{place}}…', {
          place: face.place
        }),
        onSelect: () => void remove()
      }}
    />
  )
}
