// A bot's GitHub row › Take over on its own: one box per common GitHub event. Ticking one makes the
// bot's automation for that event (in every repository it works in); unticking deletes it. Its other
// GitHub automations, with filters or several events, are listed to open on the Automations page.
import React, { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import { readBotThreadReplies } from '@/lib/bot-catalog-snapshot'
import type { Bot } from '../../../../../shared/bot-types'
import { EVENT_ONLY_SCHEDULE } from '../../../../../shared/automation-event-triggers'
import { takeOverAutomations } from './github-take-over'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { deleteBotAutomation } from '../../automations/hosts/automation-host-client'
import { BotConnectorSection } from '../connectors/bot-connector-people'
import { openBotAutomation, openBotAutomations } from '../automations/bot-automation-open'
import { botErrorMessage } from '../core/bot-presentation'
import { useBotActivityAuthorityRead } from '../work/use-bot-activity'
import type { BotReadAuthority } from '../hosts/bot-read-authority'

type TakeOverEvent = 'ci_failed' | 'review' | 'comment' | 'pr_merged' | 'pr_closed' | 'issue_opened'

const EVENTS: readonly TakeOverEvent[] = [
  'ci_failed',
  'review',
  'comment',
  'pr_merged',
  'pr_closed',
  'issue_opened'
]

function useEventWords(): Record<TakeOverEvent, { label: string; prompt: string }> {
  const t = useTranslate()
  return {
    ci_failed: {
      label: t('bots.github.takeOver.ci', 'CI fails'),
      prompt: t(
        'bots.github.takeOver.ciPrompt',
        'CI failed on this pull request. Find out why and fix it.'
      )
    },
    review: {
      label: t('bots.github.takeOver.review', 'Someone reviews a pull request'),
      prompt: t(
        'bots.github.takeOver.reviewPrompt',
        'Someone reviewed this pull request. Work through their comments.'
      )
    },
    comment: {
      label: t('bots.github.takeOver.comment', 'Someone comments'),
      prompt: t(
        'bots.github.takeOver.commentPrompt',
        'Someone commented on this issue or pull request. Read it and help if it is for you.'
      )
    },
    pr_merged: {
      label: t('bots.github.takeOver.merged', 'A pull request is merged'),
      prompt: t(
        'bots.github.takeOver.mergedPrompt',
        'This pull request was merged. Clean up its branch and linked issues.'
      )
    },
    pr_closed: {
      label: t('bots.github.takeOver.closed', 'A pull request is closed without merging'),
      prompt: t(
        'bots.github.takeOver.closedPrompt',
        'This pull request was closed without merging. Tidy up anything it left behind.'
      )
    },
    issue_opened: {
      label: t('bots.github.takeOver.issue', 'A new issue is opened'),
      prompt: t(
        'bots.github.takeOver.issuePrompt',
        'A new issue was opened. Look into it and reply with what you find.'
      )
    }
  }
}

/** Makes the bot's automation for `event`, or deletes the ones `made`; a failure is a toast. */
async function setTakeOver(
  bot: Bot,
  event: TakeOverEvent,
  on: boolean,
  words: {
    name: string
    prompt: string
    made: readonly string[]
    authority: BotReadAuthority | null
  }
): Promise<void> {
  try {
    if (on) {
      await callBotRpc(bot, 'automation.create', {
        name: words.name,
        prompt: words.prompt,
        agentId: bot.agent,
        bot: {
          botId: bot.id,
          runsIn: 'new',
          // Its run answers on the issue or pull request, where the cloud can bind the thread.
          resultsTo: readBotThreadReplies(bot.hostId) ? 'thread' : 'chat'
        },
        workspaceMode: 'existing',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...EVENT_ONLY_SCHEDULE,
        on: [{ id: `on-github-${event}`, source: 'github', event }]
      })
    } else if (words.authority) {
      for (const id of words.made) {
        await deleteBotAutomation(bot, id, words.authority)
      }
    }
  } catch (error) {
    toast.error(botErrorMessage(error))
  }
}

export function GitHubTakeOver({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const words = useEventWords()
  const { read, refresh } = useBotActivityAuthorityRead(bot)
  const [busy, setBusy] = useState<TakeOverEvent | null>(null)
  const rows = (read?.activity.automations ?? []).filter(
    (row) => row.automation.on?.some((trigger) => trigger.source === 'github') === true
  )
  const boxed = new Set(EVENTS.flatMap((event) => takeOverAutomations(rows, event)))
  const others = rows.filter((row) => !boxed.has(row))
  const toggle = (event: TakeOverEvent, on: boolean): void => {
    setBusy(event)
    void setTakeOver(bot, event, on, {
      name: t('bots.github.takeOver.name', 'GitHub: {{event}}', { event: words[event].label }),
      prompt: words[event].prompt,
      made: takeOverAutomations(rows, event).map((row) => row.automation.id),
      authority: read?.authority ?? null
    }).then(() => {
      refresh()
      setBusy(null)
    })
  }
  return (
    <BotConnectorSection
      title={t('bots.github.takeOver.title', 'Take over on its own')}
      action={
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
      }
    >
      <div className="mb-4 space-y-2">
        <p className="text-xs leading-5 text-muted-foreground">
          {t(
            'bots.github.takeOver.note',
            'It starts work by itself when one of these happens in a repository it works in.'
          )}
        </p>
        <div className="divide-y divide-border rounded-md border border-border/70">
          {EVENTS.map((event) => {
            const made = takeOverAutomations(rows, event)
            const paused = made.length > 0 && made.every((row) => !row.automation.enabled)
            return (
              <label
                key={event}
                className="flex min-w-0 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm"
              >
                <Checkbox
                  checked={made.length > 0}
                  disabled={read === null || busy !== null}
                  onCheckedChange={(on) => toggle(event, on === true)}
                />
                <span className="min-w-0 flex-1 truncate">{words[event].label}</span>
                {paused ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t('bots.github.takeOver.paused', 'Paused')}
                  </span>
                ) : null}
              </label>
            )
          })}
        </div>
        {others.length > 0 ? (
          <div className="divide-y divide-border rounded-md border border-border/70">
            {others.map((row) => (
              <button
                key={row.key}
                type="button"
                className="flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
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
        ) : null}
      </div>
    </BotConnectorSection>
  )
}
