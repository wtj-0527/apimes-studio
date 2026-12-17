import { translate } from '@/i18n/i18n'
import {
  BOT_GITHUB_OFF,
  type ConnectorGitHubInstallation
} from '../../../../../shared/connector-bot-github-contract'
import type { Bot } from '../../../../../shared/bot-types'
import { HOW_TO_ASK_ESCAPED } from '../BotHowToAsk'
import { hostSetupErrorMessage } from '../bot-host-copy'

/** What to tell the owner for a GitHub error code, the cloud's or the host's; `hostName` names a server. */
export function botGitHubErrorMessage(code: string, hostName: string | null): string {
  const onHost = hostSetupErrorMessage(code, 'GitHub', hostName)
  if (onHost) {
    return onHost
  }
  switch (code) {
    case 'github_default_unsupported':
    case 'github_bot_unavailable':
      return translate(
        'bots.github.defaultUnavailable',
        'This host cannot use that default bot. Refresh GitHub and check bot access.'
      )
    case BOT_GITHUB_OFF:
      return translate('bots.github.errors.off', 'GitHub is coming soon.')
    case 'github_approval':
      return translate(
        'bots.github.errors.github_approval',
        'GitHub authorization was declined or needs approval.'
      )
    case 'github_code':
      return translate(
        'bots.github.errors.github_code',
        'GitHub did not return an authorization code. Check the GitHub App OAuth settings.'
      )
    case 'github_oauth':
      return translate(
        'bots.github.errors.github_oauth',
        'GitHub could not exchange the authorization code.'
      )
    case 'github_installation':
      return translate(
        'bots.github.errors.github_installation',
        'Could not verify the GitHub App installation. Check the selected organization.'
      )
    case 'github_identity':
      return translate('bots.github.errors.github_identity', 'Could not verify the GitHub user.')
    case 'github_repositories':
      return translate(
        'bots.github.errors.github_repositories',
        'Could not read the authorized repositories. Check repository access.'
      )
    case 'github_refresh':
      return translate(
        'bots.github.errors.github_refresh',
        'Authorization returned. Refresh to check the saved account.'
      )
    case 'expired':
      return translate(
        'bots.github.errors.replaced',
        'GitHub didn’t finish. A newer Linear or GitHub connect may have replaced it. Start again.'
      )
    case 'already_linked':
      return translate(
        'bots.github.errors.alreadyLinked',
        'This Orca account is linked to another GitHub user. Unlink it in Settings › Integrations › GitHub first.'
      )
    case 'wrong_account':
      return translate(
        'bots.github.errors.wrongAccount',
        'This sign-in was started from another Orca account. Sign in with GitHub again from this one.'
      )
    case 'rate_limited':
      return translate(
        'bots.github.errors.rateLimited',
        'Too many tries. Wait a minute, then try again.'
      )
    case 'github_unavailable':
      return translate('bots.github.errors.unavailable', 'GitHub did not answer. Try again.')
    case 'signed_out':
      return translate('bots.github.errors.signedOut', 'Sign in to Orca Cloud to connect GitHub.')
    case 'cloud_unreachable':
      return translate(
        'bots.github.errors.unreachable',
        'Orca Cloud could not be reached. Check your connection and try again.'
      )
    default:
      return translate('bots.errors.generic', 'Something went wrong. Try again.')
  }
}

/** "How to ask", the same wherever it shows; render it with BotHowToAsk. */
export function gitHubHowToAsk(bot: Bot, command?: string): string {
  if (!command) {
    return ''
  }
  return translate(
    'bots.github.howToAsk',
    'Mention <code>{{mention}} {{handle}} …</code> on an issue or pull request.',
    { mention: command, handle: bot.folder, ...HOW_TO_ASK_ESCAPED }
  )
}

/** An installation as the owner picked it on GitHub: its repositories, or the whole account. */
export function gitHubInstallationLabel(installation: ConnectorGitHubInstallation): string {
  return installation.repositories === null
    ? translate('bots.github.allRepositories', 'All repositories of {{account}}', {
        account: installation.accountLogin
      })
    : installation.repositories.map((repository) => repository.fullName).join(', ')
}

/** Whose git login the bot pushes with, and from where. */
export function gitHubPushesAs(bot: Pick<Bot, 'name'>, hostName: string | null): string {
  return hostName
    ? translate(
        'bots.github.setup.pushesOnHost',
        '{{name}} pushes code from {{host}} with its git login.',
        {
          name: bot.name,
          host: hostName
        }
      )
    : translate(
        'bots.github.setup.pushesAsYou',
        '{{name}} pushes code from this computer with your own git login.',
        { name: bot.name }
      )
}

/** What to type on an issue or pull request to ask the bot. */
export function gitHubMention(bot: Pick<Bot, 'folder'>, command: string): string {
  return `${command} ${bot.folder}`
}

/** Settings › Integrations' GitHub section, where GitHub is signed in and the Orca app installed once. */
export function gitHubSettingsSection(hostName: string | null): string {
  const section = translate('bots.github.account.title', 'GitHub event wakes')
  return hostName
    ? translate(
        'bots.github.globalFirst.sectionOnHost',
        'Settings › Integrations › {{section}} for {{host}}',
        {
          section,
          host: hostName
        }
      )
    : translate('bots.github.globalFirst.section', 'Settings › Integrations › {{section}}', {
        section
      })
}

/** Why a bot can't use GitHub yet: signing in and installing happen once, in Settings › Integrations. */
export function gitHubGlobalFirstMessage(
  step:
    | { kind: 'connect' | 'waiting' }
    | { kind: 'install'; login: string; requested: boolean; ipAllowListBlocked: boolean },
  hostName: string | null
): string {
  const place = gitHubSettingsSection(hostName)
  if (step.kind !== 'install') {
    return translate(
      'bots.github.globalFirst.signIn',
      'Sign in to GitHub once in {{place}} first. Each bot then only picks who can ask it and which repositories and events wake it.',
      { place }
    )
  }
  if (step.ipAllowListBlocked) {
    return gitHubIpAllowListMessage()
  }
  return step.requested
    ? translate(
        'bots.github.globalFirst.requested',
        'Signed in as @{{login}}. An owner of the organization has been asked to approve the Orca app; follow it in {{place}}.',
        { login: step.login, place }
      )
    : translate(
        'bots.github.globalFirst.install',
        'Signed in as @{{login}}. Install the Orca app on your repositories in {{place}} first.',
        { login: step.login, place }
      )
}

/** Shown instead of "not installed" when GitHub refuses Orca due to an org IP allow list. */
export function gitHubIpAllowListMessage(): string {
  return translate(
    'bots.github.connect.ipAllowList',
    'Your organization\'s IP allow list blocks Orca. In your GitHub organization settings, under IP allow list, turn on "Enable IP allow list configuration for installed GitHub Apps".'
  )
}

/** One line for the installs, e.g. "3 repositories in stablyai"; the full list is gitHubInstallationLabel. */
export function gitHubInstallationsSummary(
  installations: readonly ConnectorGitHubInstallation[]
): string {
  const repositories = installations.flatMap((installation) => installation.repositories ?? [])
  if (installations.length === 1 && (installations[0].repositories?.length ?? 0) <= 1) {
    return gitHubInstallationLabel(installations[0])
  }
  const accounts = installations.map((installation) => installation.accountLogin).join(', ')
  return installations.some((installation) => installation.repositories === null)
    ? translate('bots.github.repositoriesIn', 'Repositories in {{accounts}}', { accounts })
    : translate('bots.github.repositoryCount', '{{count}} repositories in {{accounts}}', {
        count: repositories.length,
        accounts,
        defaultValue_one: '{{count}} repository in {{accounts}}'
      })
}
