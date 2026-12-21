// A bot's GitHub row › Its repositories: of those the account let the app see in this organization,
// the ones the bot answers and wakes in. All of them, with new ones, until the owner unticks one.
import React, { useState } from 'react'
import { toast } from 'sonner'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import type { ConnectorGitHubInstallation } from '../../../../../shared/connector-bot-github-contract'
import { CONNECTOR_CLIENT_LIMITS } from '../../../../../shared/connectors/connector-client-limits'
import { botErrorMessage } from '../bot-presentation'
import { BotConnectorSection } from '../bot-connector-people'

/** The repositories `bot` keeps to once `repoId` is ticked or unticked; undefined is all of them. */
export function gitHubReposAfter(
  kept: readonly string[] | undefined,
  all: readonly string[],
  repoId: string,
  on: boolean
): string[] | undefined {
  const now = new Set(kept ?? all)
  if (on) {
    now.add(repoId)
  } else {
    now.delete(repoId)
  }
  return all.every((id) => now.has(id)) ? undefined : all.filter((id) => now.has(id))
}

export function GitHubBotRepositories({
  bot,
  installation
}: {
  bot: Bot
  installation: ConnectorGitHubInstallation
}): React.JSX.Element | null {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const repositories = (installation.repositories ?? []).flatMap((repo) =>
    repo.repoId ? [{ id: repo.repoId, name: repo.fullName }] : []
  )
  if (installation.repositories === null || repositories.length === 0) {
    return null
  }
  const all = repositories.map((repo) => repo.id)
  const kept = bot.github?.repos?.[installation.installationId]
  const keeps = (id: string): boolean => !kept || kept.includes(id)
  const toggle = (id: string, on: boolean): void => {
    const next = gitHubReposAfter(kept, all, id, on)
    if (next && next.length > CONNECTOR_CLIENT_LIMITS.maxBotWorkspaceRepos) {
      toast.error(
        t('bots.github.repos.tooMany', 'Pick at most {{max}} repositories, or all of them.', {
          max: CONNECTOR_CLIENT_LIMITS.maxBotWorkspaceRepos
        })
      )
      return
    }
    const repos = Object.fromEntries(
      Object.entries(bot.github?.repos ?? {}).filter(([id]) => id !== installation.installationId)
    )
    if (next) {
      repos[installation.installationId] = next
    }
    setSaving(true)
    void updateBot(bot, {
      github: {
        ...bot.github,
        repos: Object.keys(repos).length > 0 ? repos : undefined
      }
    })
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => setSaving(false))
  }
  return (
    <BotConnectorSection title={t('bots.github.repos.title', 'Repositories it works in')}>
      <div className="mb-4 divide-y divide-border rounded-md border border-border/70">
        {repositories.map((repo) => (
          <label
            key={repo.id}
            className="flex min-w-0 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm"
          >
            <Checkbox
              checked={keeps(repo.id)}
              disabled={saving}
              onCheckedChange={(on) => toggle(repo.id, on === true)}
            />
            <span className="min-w-0 flex-1 truncate">{repo.name}</span>
          </label>
        ))}
      </div>
    </BotConnectorSection>
  )
}
