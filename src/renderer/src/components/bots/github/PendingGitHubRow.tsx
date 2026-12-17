import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cancelConnectorConnect } from '@/lib/connector-connect-state'
import { reopenGitHubAdd, usePendingGitHubAdd } from '@/lib/connector-connect-store'
import type { Bot } from '../../../../../shared/bot-types'
import { BotConnectorRowFrame } from '../BotConnectorRow'
import { ConnectorPageBrowserPicker } from '../ConnectorPageBrowserPicker'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import { botToolSignInBrowserChoices, botToolSignInWords } from '../bot-tool-sign-in-action'
import { useBotHostLabel } from '../use-bot-host-label'
import { botGitHubErrorMessage } from './bot-github-copy'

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
    >
      <Button
        size="sm"
        variant="ghost"
        onClick={() => cancelConnectorConnect(bot.hostId, 'github')}
      >
        {t('bots.share.cancelSignIn', 'Cancel sign-in')}
      </Button>
    </BotConnectorRowFrame>
  )
}
