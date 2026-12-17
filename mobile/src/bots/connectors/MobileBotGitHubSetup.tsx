// Add GitHub as a page inside the bot's settings: the desktop's BotGitHubSetupDialog. GitHub is signed in
// and the Orca app installed once, in Settings › Bots on the computer; here the bot only turns on for it.
import { useState, type ReactNode } from 'react'
import {
  BOT_GITHUB_OFF,
  type ConnectorGitHubInstallation
} from '../../../../src/shared/connector-bot-github-contract'
import { githubCommentCommand } from '../../../../src/shared/github-comment-command'
import { BOT_CONNECTOR_NAMES } from '../../../../src/shared/bots/bot-templates'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { ListRow } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useBackClaim } from '../../navigation/use-back-claim'
import { SettingsSection } from '../../settings/settings-screen-frame'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { PhoneBot } from '../host-bots-operations'
import { MobileConnectorLogo } from '../MobileConnectorSourceIcon'
import { useFollowHost } from './MobileConnectorAccountParts'
import {
  connectorAccountErrorMessage,
  gitHubGlobalFirstNote
} from './mobile-connector-account-copy'
import { MobileConnectorTryIt } from './MobileConnectorTryIt'
import type { PhoneGitHubView } from './use-phone-connector-account'

/** The repositories as one line, as the desktop's gitHubInstallationLabel. */
function gitHubRepositoriesLine(
  installation: ConnectorGitHubInstallation,
  allOf: (account: string) => string
): string {
  return installation.repositories === null
    ? allOf(installation.accountLogin)
    : installation.repositories.map((repository) => repository.fullName).join(', ')
}

export function MobileBotGitHubSetup(props: {
  client: RpcClient | null
  bot: PhoneBot
  github: { view: PhoneGitHubView; refresh: () => Promise<void> }
  hostName: string
  online: boolean
  banner: ReactNode
  showToast: (message: string) => void
  save: (updates: { github: Record<string, never> }) => Promise<boolean>
  onClose: () => void
  /** On GitHub, after Try it: its page takes over. */
  onDone: () => void
}) {
  const t = useMobileTranslation()
  const { bot, github, hostName } = props
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  useBackClaim(() => {
    if (done) {
      props.onDone()
    } else {
      props.onClose()
    }
    return true
  })
  const state = github.view.status === 'ready' ? github.view.value : null
  const step =
    github.view.status === 'loading'
      ? 'checking'
      : !state
        ? 'failed'
        : !state.account || state.installations.length === 0
          ? 'global-first'
          : 'turn-on'
  // Follows the computer while GitHub is signed in or installed from its Settings › Bots.
  useFollowHost(step === 'global-first', github.refresh)

  const turnOn = async () => {
    setSaving(true)
    const saved = bot.github !== null || (await props.save({ github: {} }))
    setSaving(false)
    if (saved) {
      setDone(true)
    }
  }

  if (done) {
    const command = githubCommentCommand(state?.commentCommand, bot.folder)
    return (
      <MobileConnectorTryIt
        connector="github"
        subtitle={t('bots.github.setup.isOn', '{{name}} is on GitHub', { name: bot.name })}
        heading={command ? t('bots.github.setup.tryIt', 'Try it on any issue or PR') : 'GitHub'}
        prompt={{
          text: command
            ? `${command} ${t('bots.github.setup.preview.ask', 'review this PR')}`
            : t('bots.github.setup.isOn', '{{name}} is on GitHub', { name: bot.name }),
          copy: command
        }}
        footer={t(
          'bots.github.setup.pushesOnHost',
          '{{name}} pushes code from {{host}} with its git login.',
          { name: bot.name, host: hostName }
        )}
        banner={props.banner}
        showToast={props.showToast}
        onDone={props.onDone}
      />
    )
  }
  const mark = <MobileConnectorLogo source="github" size={28} />
  const error = (code: string) => connectorAccountErrorMessage('github', code, hostName, t)
  const body = (() => {
    switch (step) {
      case 'checking':
        return (
          <MobileStateView loading title={t('bots.github.setup.checking', 'Checking GitHub…')} />
        )
      case 'failed': {
        const code = github.view.status === 'failed' ? github.view.error : ''
        return (
          <MobileStateView
            iconElement={mark}
            title={error(code)}
            action={
              code === BOT_GITHUB_OFF || !props.online
                ? null
                : {
                    label: t('bots.github.setup.retry', 'Try again'),
                    onPress: () => void github.refresh()
                  }
            }
          />
        )
      }
      case 'global-first':
        return (
          <MobileStateView iconElement={mark} title={gitHubGlobalFirstNote(state, hostName, t)} />
        )
      case 'turn-on':
        return (
          <SettingsSection
            first
            title={t('bots.github.setup.repositories', 'Repositories')}
            footer={t('bots.connect.signedInAs', 'Signed in as {{who}}', {
              who: `@${state?.account?.login ?? ''}`
            })}
          >
            {(state?.installations ?? []).map((installation) => (
              <ListRow
                key={installation.installationId}
                leading={<MobileConnectorLogo source="github" size={20} />}
                title={installation.accountLogin}
                subtitle={gitHubRepositoriesLine(installation, (account) =>
                  t('bots.github.allRepositories', 'All repositories of {{account}}', {
                    account
                  })
                )}
              />
            ))}
          </SettingsSection>
        )
    }
  })()
  return (
    <>
      <SheetHeader
        title={BOT_CONNECTOR_NAMES.github}
        subtitle={t('bots.setup.for', 'for {{name}}', { name: bot.name })}
        leading={{ label: t('bots.github.setup.close', 'Close'), onPress: props.onClose }}
        trailing={
          step === 'turn-on'
            ? {
                label: bot.github
                  ? t('bots.github.setup.finish', 'Done')
                  : t('bots.connect.turnOnShort', 'Turn on'),
                busy: saving,
                disabled: !props.online,
                onPress: () => void turnOn()
              }
            : undefined
        }
      />
      {props.banner}
      {body}
    </>
  )
}
