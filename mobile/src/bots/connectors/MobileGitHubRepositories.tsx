// A bot's GitHub page › Repositories it works in: of those the account let the app see in this
// organization, ticked as on the desktop (Bot.github.repos); all of them while none is unticked.
import { useState } from 'react'
import { BookMarked, Check } from '../../components/icons/app-icons'
import type { ConnectorGitHubInstallation } from '../../../../src/shared/connector-bot-github-contract'
import { gitHubReposAfter, gitHubReposWith } from '../../../../src/shared/bots/github-repo-scope'
import { CONNECTOR_CLIENT_LIMITS } from '../../../../src/shared/connectors/connector-client-limits'
import type { BotUpdateParams } from '../../../../src/shared/rpc-contract/bots-params'
import { ListRow, LIST_LEADING_INSET } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { SettingsSection } from '../../settings/settings-screen-frame'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { PhoneBot } from '../core/host-bots-operations'

/** The installation's repositories by id; none when it lets the app see the whole account. */
export function repositoryIds(
  installation: ConnectorGitHubInstallation
): { id: string; name: string }[] {
  return (installation.repositories ?? []).flatMap((repo) =>
    repo.repoId ? [{ id: repo.repoId, name: repo.fullName }] : []
  )
}

export function MobileGitHubRepositories(props: {
  bot: PhoneBot
  installation: ConnectorGitHubInstallation
  online: boolean
  save: (updates: BotUpdateParams['updates']) => Promise<boolean>
  showToast: (message: string, durationMs?: number) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const [busy, setBusy] = useState(false)
  const { bot, installation } = props
  const repositories = repositoryIds(installation)
  const kept = bot.github?.repos?.[installation.installationId]
  const tick = (repoId: string, on: boolean) => {
    const next = gitHubReposAfter(
      kept,
      repositories.map((repo) => repo.id),
      repoId,
      on
    )
    if (next && next.length > CONNECTOR_CLIENT_LIMITS.maxBotWorkspaceRepos) {
      props.showToast(
        t('bots.github.repos.tooMany', 'Pick at most {{max}} repositories, or all of them.', {
          max: CONNECTOR_CLIENT_LIMITS.maxBotWorkspaceRepos
        }),
        2400
      )
      return
    }
    setBusy(true)
    void props
      .save({
        github: {
          ...bot.github,
          repos: gitHubReposWith(bot.github?.repos, installation.installationId, next)
        }
      })
      .finally(() => setBusy(false))
  }
  return (
    <SettingsSection
      title={t('bots.github.repos.title', 'Repositories it works in')}
      separatorInset={LIST_LEADING_INSET}
    >
      {repositories.map((repo) => {
        const ticked = !kept || kept.includes(repo.id)
        return (
          <ListRow
            key={repo.id}
            title={repo.name}
            leading={<BookMarked size={18} color={colors.textSecondary} />}
            accessory={
              ticked ? <Check size={17} color={colors.textPrimary} strokeWidth={2.4} /> : null
            }
            checked={ticked}
            accessibilityRole="checkbox"
            disabled={!props.online || busy}
            onPress={() => tick(repo.id, !ticked)}
          />
        )
      })}
    </SettingsSection>
  )
}
