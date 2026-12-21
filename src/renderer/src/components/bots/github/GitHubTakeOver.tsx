// A bot's GitHub row › Take over on its own: the bot's automations that GitHub events start, each
// opening on the Automations page, and the common ones to ask for in its Chat, where automations are made.
import React from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { BotConnectorSection } from '../bot-connector-people'
import { openBotAutomation, openBotAutomations } from '../bot-automation-open'
import { useBotActivity } from '../use-bot-activity'
import { askBotInChat } from '../webhooks/ask-bot-in-chat'

type Pick = { key: string; label: string; draft: string }

function usePicks(): Pick[] {
  const t = useTranslate()
  return [
    {
      key: 'ci',
      label: t('bots.github.takeOver.ci', 'CI fails'),
      draft: t(
        'bots.github.takeOver.ciDraft',
        'When CI fails on my pull requests on GitHub, find out why and fix it.'
      )
    },
    {
      key: 'review',
      label: t('bots.github.takeOver.review', 'Someone reviews my pull request'),
      draft: t(
        'bots.github.takeOver.reviewDraft',
        'When someone reviews my pull requests on GitHub, work through their comments.'
      )
    },
    {
      key: 'merged',
      label: t('bots.github.takeOver.merged', 'A pull request is merged'),
      draft: t(
        'bots.github.takeOver.mergedDraft',
        'After my pull requests on GitHub are merged, clean up their branches and linked issues.'
      )
    },
    {
      key: 'issue',
      label: t('bots.github.takeOver.issue', 'A new issue is opened'),
      draft: t(
        'bots.github.takeOver.issueDraft',
        'When a new issue is opened on GitHub, look into it and reply with what you find.'
      )
    }
  ]
}

export function GitHubTakeOver({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const picks = usePicks()
  const rows = useBotActivity(bot).automations.filter((row) =>
    row.automation.on?.some((trigger) => trigger.source === 'github')
  )
  return (
    <BotConnectorSection
      title={t('bots.github.takeOver.title', 'Take over on its own')}
      action={
        rows.length > 0 ? (
          <Button
            variant="link"
            size="inlineText"
            onClick={() =>
              openBotAutomations({
                workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
                name: bot.name,
                hostId: bot.hostId
              })
            }
          >
            {t('bots.github.takeOver.all', 'Automations')}
          </Button>
        ) : undefined
      }
    >
      <div className="mb-4 space-y-2">
        {rows.length > 0 ? (
          <div className="divide-y divide-border rounded-md border border-border/70">
            {rows.map((row) => (
              <button
                key={row.key}
                type="button"
                className="flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                onClick={() => openBotAutomation(bot.hostId, row.automation.id, null)}
              >
                <span className="min-w-0 flex-1 truncate">{row.automation.name}</span>
                {row.automation.enabled ? null : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t('bots.github.takeOver.paused', 'Paused')}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              'bots.github.takeOver.none',
              'It can start work by itself when something happens on GitHub. Pick one to set up in its chat.'
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {picks.map((pick) => (
            <Button
              key={pick.key}
              variant="outline"
              size="xs"
              onClick={() => askBotInChat(bot, pick.draft)}
            >
              <Plus />
              {pick.label}
            </Button>
          ))}
        </div>
      </div>
    </BotConnectorSection>
  )
}
