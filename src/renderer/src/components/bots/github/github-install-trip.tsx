import React, { useId, useRef } from 'react'
import { BookMarked, Check, Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { awaitGitHubChange, useGitHubAwait } from '@/lib/bot-github-state'
import type { BotRef } from '@/lib/bot-hosts'
import type { ConnectorBrowser } from '@/lib/connector-page-browser-policy'
import {
  closeGitHubInstall,
  GITHUB_INSTALL_FOLLOW,
  type GitHubInstallRecord,
  minimizeGitHubInstall,
  tripToGitHubInstall
} from '@/lib/bot-github-install-record'
import { useConnectorConnect } from '@/lib/connector-connect-state'
import type { ConnectorGitHubInstallation } from '../../../../../shared/connector-bot-github-contract'
import { gitHubInstallationLabel, gitHubInstallationsSummary } from './bot-github-copy'
import { GitHubRepositoryGroups } from './github-repository-groups'

/** What a trip to GitHub added to installs the owner already had: new installs, and repositories. */
export function addedFromGitHub(
  before: readonly ConnectorGitHubInstallation[],
  after: readonly ConnectorGitHubInstallation[]
): { newInstalls: Set<string>; names: string[] } {
  const newInstalls = new Set<string>()
  const names: string[] = []
  // A first install is the whole list, nothing to point out.
  if (before.length === 0) {
    return { newInstalls, names }
  }
  for (const installation of after) {
    const was = before.find((old) => old.installationId === installation.installationId)
    if (!was) {
      newInstalls.add(installation.installationId)
      names.push(installation.accountLogin)
    } else if (was.repositories && installation.repositories) {
      const had = new Set(was.repositories.map((repository) => repository.fullName))
      for (const repository of installation.repositories) {
        if (!had.has(repository.fullName)) {
          names.push(repository.fullName)
        }
      }
    }
  }
  return { newInstalls, names }
}

/** What the pill reports once GitHub saved: each repository added, or an organization added whole. */
export function addedOnGitHub(
  before: readonly ConnectorGitHubInstallation[],
  after: readonly ConnectorGitHubInstallation[]
): string[] {
  return after.flatMap((installation) => {
    const was = before.find((old) => old.installationId === installation.installationId)
    if (!installation.repositories || was?.repositories === null) {
      return was ? [] : [installation.accountLogin]
    }
    const had = new Set(was?.repositories?.map((repository) => repository.fullName) ?? [])
    return installation.repositories
      .map((repository) => repository.fullName)
      .filter((name) => !had.has(name))
  })
}

export type GitHubInstallTrip = {
  bot: BotRef
  /** `before` undefined: the same trip again (Open again). */
  opened: (destination: ConnectorBrowser, before: ConnectorGitHubInstallation[] | undefined) => void
  /** The page is in the system browser and GitHub is still being followed. */
  inSystemBrowser: boolean
  before: ConnectorGitHubInstallation[] | null
}

export function useGitHubInstallDismiss(record: GitHubInstallRecord): {
  dismiss: () => void
  onSignInStart: (attempt: Promise<void>) => void
} {
  const { bot, waiting } = record
  const connecting = useConnectorConnect(bot.hostId, 'github').status === 'waiting'
  const signInOwner = useRef<{ bot: GitHubInstallRecord['bot'] } | null>(null)
  const onSignInStart = (attempt: Promise<void>): void => {
    const owner = { bot }
    signInOwner.current = owner
    const clear = (): void => {
      if (signInOwner.current === owner) {
        signInOwner.current = null
      }
    }
    void attempt.then(clear, clear)
  }
  const dismiss = (): void => {
    // An Orca sign-in started by this setup still needs its continuation in the pill.
    if (waiting || connecting || signInOwner.current?.bot === bot) {
      minimizeGitHubInstall()
    } else {
      closeGitHubInstall()
    }
  }
  return { dismiss, onSignInStart }
}

/** The setup's trips to GitHub's install page, kept in its saved record; Orca's browser minimizes it. */
export function useGitHubInstallTrip(record: GitHubInstallRecord): GitHubInstallTrip {
  return {
    bot: record.bot,
    opened: (destination, before) => {
      const wait = awaitGitHubChange(
        record.bot.hostId,
        Number.POSITIVE_INFINITY,
        GITHUB_INSTALL_FOLLOW
      )
      tripToGitHubInstall(
        record.bot.hostId,
        destination === 'regular' ? 'system-browser' : 'orca-browser',
        wait,
        before
      )
    },
    inSystemBrowser: record.waiting && record.inSystemBrowser,
    before: record.before
  }
}

/** The installs and what the last trip to GitHub found; more are added in Settings › Bots › GitHub. */
export function GitHubInstalledRepositories({
  installations,
  trip,
  compact = false
}: {
  installations: ConnectorGitHubInstallation[]
  trip: GitHubInstallTrip
  /** One summary line with Manage, once the bot is on. */
  compact?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const githubAwait = useGitHubAwait(trip.bot.hostId)
  const added = addedFromGitHub(trip.before ?? [], installations)
  const headingId = useId()
  return (
    <div className="space-y-1">
      {compact ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <BookMarked className="size-4 shrink-0" />
          <span
            className="min-w-0 flex-1 truncate"
            title={installations.map(gitHubInstallationLabel).join(', ')}
          >
            {gitHubInstallationsSummary(installations)}
          </span>
        </div>
      ) : (
        <section aria-labelledby={headingId} className="space-y-1.5">
          <h3 id={headingId} className="text-xs font-medium text-muted-foreground">
            {t('bots.github.setup.repositories', 'Repositories')}
          </h3>
          <GitHubRepositoryGroups installations={installations} newInstalls={added.newInstalls} />
        </section>
      )}
      {githubAwait === 'checking' ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t('bots.github.setup.checkingInstalls', 'Checking GitHub for changes…')}
        </p>
      ) : githubAwait === 'unchanged' ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t(
            'bots.github.setup.noChanges',
            'No new repositories or organizations from GitHub yet.'
          )}
        </p>
      ) : added.names.length > 0 ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="size-4 shrink-0" />
          {t('bots.github.setup.added', 'Added from GitHub: {{names}}.', {
            names: added.names.join(', ')
          })}
        </p>
      ) : null}
    </div>
  )
}
