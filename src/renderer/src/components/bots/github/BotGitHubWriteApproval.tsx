// The GitHub row's switch: whether the bot's GitHub writes wait for its owner on a Needs you item.
// Only a person turns it off (bots.outboundApproval.set refuses any agent's CLI).
import React, { useState } from 'react'
import { toast } from 'sonner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { botErrorMessage } from '../core/bot-presentation'

export function BotGitHubWriteApproval({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const title = t('bots.github.approveWrites', 'Approve each GitHub reply')
  const set = (github: boolean): void => {
    setSaving(true)
    void callBotRpc(bot, 'bots.outboundApproval.set', { botId: bot.id, github })
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => setSaving(false))
  }
  return (
    <div className="flex items-center gap-3 rounded-md border border-border/70 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">
          {t(
            'bots.github.approveWritesNote',
            'Its comments, labels and closes wait on a Needs you item and go exactly as written once you approve them.'
          )}
        </span>
      </span>
      <Switch
        checked={bot.outboundApproval?.includes('github') === true}
        disabled={saving}
        pending={saving ? 'saving' : undefined}
        aria-label={title}
        onCheckedChange={set}
      />
    </div>
  )
}
