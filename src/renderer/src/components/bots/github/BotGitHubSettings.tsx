import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { useBotGitHub } from '@/lib/bot-github-state'
import type { Bot } from '../../../../../shared/bot-types'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { botErrorMessage } from '../bot-presentation'
import { useBotHostLabel } from '../use-bot-host-label'
import { ConnectorPlanNotice } from '../connector-plan/ConnectorPlanNotice'
import { GitHubAccountSettings } from './GitHubAccountSettings'
import { BotGitHubCard } from './BotGitHubCard'

export function BotGitHubSettings({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const access = useConnectorAccess(bot.hostId)
  const view = useBotGitHub(bot.hostId)
  const hostName = useBotHostLabel(bot.hostId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const allowed = !isApimesForkActive() || (access.state === 'ok' && access.github)
  const ready =
    view.status === 'ready' && view.github.account && view.github.installations.length > 0
  const enable = async (): Promise<void> => {
    if (!allowed || !ready || saving || bot.github) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await updateBot(bot, { github: {} })
    } catch (cause) {
      setError(botErrorMessage(cause))
    }
    setSaving(false)
  }
  return (
    <div className="space-y-4">
      <ConnectorPlanNotice hostId={bot.hostId} />
      {allowed ? (
        <GitHubAccountSettings botId={bot.id} hostId={bot.hostId} hostName={hostName} />
      ) : null}
      {allowed && ready ? (
        bot.github ? (
          <BotGitHubCard bot={bot} defaultOpen />
        ) : (
          <Button size="sm" disabled={saving} onClick={() => void enable()}>
            {t('bots.github.setup.add', 'Add')}
          </Button>
        )
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
