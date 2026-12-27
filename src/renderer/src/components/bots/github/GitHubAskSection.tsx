// A bot's GitHub row › How to ask it: what to type, and, when another bot here is on GitHub too,
// whether a request that names no bot comes to this one.
import React, { useState } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { botGitHubCalls } from '@/lib/bot-connector-host-calls'
import { refreshAfterConnectorConnect } from '@/lib/connector-connect-refresh'
import type { Bot } from '../../../../../shared/bot-types'
import {
  type ConnectorGitHubState,
  gitHubLinkedAccounts
} from '../../../../../shared/connector-bot-github-contract'
import { gitHubAskExample } from '../../../../../shared/bots/github-ask'
import { BotConnectorSection } from '../connectors/bot-connector-people'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { botGitHubErrorMessage } from './bot-github-copy'

/** The other bots on `bot`'s computer that answer on GitHub. */
export function useOtherGitHubBots(bot: Bot): Bot[] {
  return useHostBots(bot.hostId).filter(
    (other) => other.id !== bot.id && other.github && !other.paused
  )
}

export function GitHubAskSection({
  bot,
  github
}: {
  bot: Bot
  github: ConnectorGitHubState
}): React.JSX.Element | null {
  const t = useTranslate()
  const hostName = useBotHostLabel(bot.hostId)
  const [saving, setSaving] = useState(false)
  const others = useOtherGitHubBots(bot)
  const example = gitHubAskExample(github, bot, others.length === 0)
  if (!example) {
    return null
  }
  const accounts = gitHubLinkedAccounts(github)
  const first = accounts[0]
  const mention = github.mentionCommand ?? `${github.commentCommand}:`
  const choose = async (on: boolean): Promise<void> => {
    setSaving(true)
    for (const account of accounts) {
      const result = await botGitHubCalls(bot.hostId).setDefaultBot({
        botId: on ? bot.id : null,
        userId: github.accounts?.length ? account.userId : undefined
      })
      if (!result.ok) {
        toast.error(botGitHubErrorMessage(result.error, hostName))
        break
      }
    }
    await refreshAfterConnectorConnect('github', bot.hostId)
    setSaving(false)
  }
  const defaultLabel = t('bots.github.ask.unnamed', 'Answer when only {{mention}} is written', {
    mention
  })
  return (
    <BotConnectorSection title={t('bots.github.ask.title', 'Ask it on GitHub')}>
      <div className="mb-4 space-y-2">
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 font-mono text-xs text-foreground">
            {example}
          </code>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('bots.github.ask.copy', 'Copy')}
            onClick={() =>
              void window.api.ui
                .writeClipboardText(example.replace(/…$/, ''))
                .then(() => toast.success(t('bots.github.ask.copied', 'Copied.')))
                .catch(() => undefined)
            }
          >
            <Copy />
          </Button>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          {t(
            'bots.github.ask.where',
            'Start a comment or a line note on an issue or pull request with it.'
          )}
        </p>
        {others.length > 0 && first ? (
          <div className="flex items-center gap-3 rounded-md border border-border/70 px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{defaultLabel}</span>
              <span className="block text-xs text-muted-foreground">
                {t(
                  'bots.github.ask.unnamedNote',
                  '{{others}} can answer on GitHub too. A request that names no bot comes here.',
                  { others: others.map((other) => other.name).join(', ') }
                )}
              </span>
            </span>
            <Switch
              checked={first.defaultBotId === bot.id}
              disabled={saving}
              pending={saving ? 'saving' : undefined}
              aria-label={defaultLabel}
              onCheckedChange={(on) => void choose(on)}
            />
          </div>
        ) : null}
      </div>
    </BotConnectorSection>
  )
}
