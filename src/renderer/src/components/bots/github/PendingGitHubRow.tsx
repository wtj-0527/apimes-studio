import { useTranslate } from '@/i18n/use-translate'
import { cancelConnectorConnect } from '@/lib/connector-connect-state'
import { reopenGitHubAdd, usePendingGitHubAdd } from '@/lib/connector-connect-store'
import type { Bot } from '../../../../../shared/bot-types'
import { BotConnectorDetails, BotConnectorRowFrame } from '../connectors/BotConnectorRow'
import { ConnectorPageBrowserPicker } from '../connectors/ConnectorPageBrowserPicker'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import { botToolSignInBrowserChoices, botToolSignInWords } from '../tools/bot-tool-sign-in-action'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { botGitHubErrorMessage } from './bot-github-copy'

const GITHUB_ORIGIN = 'https://github.com'

export function GitHubBrowserPicker({
  bot,
  size,
  onBrowserOpen
}: {
  onBrowserOpen?: () => void
  bot: Bot
  size: 'xs' | 'sm'
}): React.JSX.Element | null {
  const t = useTranslate()
  const pending = usePendingGitHubAdd(bot)
  const choices = botToolSignInBrowserChoices(bot.hostId, { owned: true })
  if (!pending || !choices) {
    return null
  }
  return (
    <ConnectorPageBrowserPicker
      bot={bot}
      service="GitHub"
      label={
        pending.status === 'waiting'
          ? t('bots.apps.openPageAgain', 'Open page again')
          : t('bots.composio.tryAgain', 'Try again')
      }
      choices={choices}
      onChoose={(destination) => reopenGitHubAdd(bot, destination, onBrowserOpen)}
      size={size}
      className="relative w-auto"
    />
  )
}

export function PendingGitHubRow({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const pending = usePendingGitHubAdd(bot)
  const host = useBotHostLabel(bot.hostId)
  if (!pending) {
    return null
  }
  return (
    <BotConnectorRowFrame
      icon={null}
      logo={<BotAppBrandLogo app={{ id: 'github' }} />}
      name="GitHub"
      description={
        pending.status === 'waiting'
          ? botToolSignInWords('waiting', t, 'GitHub').line
          : botGitHubErrorMessage(pending.error, host)
      }
      status={null}
      trailing={<GitHubBrowserPicker bot={bot} size="xs" />}
      actions={{
        remove: {
          label: t('bots.toolApp.removeNamed', 'Remove {{app}}', { app: 'GitHub' }),
          onSelect: () => cancelConnectorConnect(bot.hostId, 'github', pending)
        }
      }}
    >
      <BotConnectorDetails
        rows={[
          {
            label: t('bots.toolApp.uses', 'Uses'),
            value: t('bots.apps.line.github', 'Mentions and events on issues and PRs')
          },
          {
            label: t('bots.toolApp.address', 'Address'),
            value: <span className="font-mono break-all">{GITHUB_ORIGIN}</span>
          },
          {
            label: t('bots.toolApp.people', 'People'),
            value: t(
              'bots.github.whoCanAsk.needsSetup',
              'Finish setup to link your GitHub account, then pick people here.'
            )
          },
          {
            label: t('bots.toolApp.signInLabel', 'Sign-in'),
            value:
              pending.status === 'waiting'
                ? t('bots.apps.signInAllow', 'Sign in to {{app}} and allow access.', {
                    app: 'GitHub'
                  })
                : t('bots.apps.couldNotSignIn', 'Couldn’t sign in to {{app}}', { app: 'GitHub' })
          }
        ]}
      />
    </BotConnectorRowFrame>
  )
}
