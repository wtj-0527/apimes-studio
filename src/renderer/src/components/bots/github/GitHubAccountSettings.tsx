import React from 'react'
import { repositoryEditor } from './RepositoryEditor'
import { BotConnectorDetails } from '../BotConnectorRow'
import { GitHubRepositoryGroups } from './github-repository-groups'

import { useGitHubSettingsTarget } from './github-settings-target'
import { refreshAfterConnectorConnect } from '@/lib/connector-connect-refresh'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { SettingsSubsectionHeader } from '@/components/settings/form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostLabel } from '../use-bot-host-label'
import { useHostBots } from '@/lib/bot-catalog'
import { botGitHubCalls } from '@/lib/bot-connector-host-calls'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import {
  cancelConnectorConnect,
  startConnectorConnect,
  useConnectorConnect
} from '@/lib/connector-connect-state'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { awaitGitHubChange, useBotGitHub } from '@/lib/bot-github-state'
import { GITHUB_INSTALL_FOLLOW } from '@/lib/bot-github-install-record'
import { useBotHostPagesOpen } from '@/lib/bot-host-page'
import { openConnectorPageByDefault } from '@/lib/connector-page-browser-open'
import { connectorBrowserChoices } from '@/lib/connector-page-browser-policy'
import {
  type ConnectorGitHubLinkedAccount,
  type ConnectorGitHubInstallation,
  gitHubLinkedAccounts
} from '../../../../../shared/connector-bot-github-contract'
import { STATUS_DOT_CLASSES } from '../bot-connector-row-parts'
import { ConnectorDefaultBotPicker } from '../ConnectorDefaultBotPicker'
import { ConnectorPageBrowserPicker } from '../ConnectorPageBrowserPicker'
import { botGitHubErrorMessage } from './bot-github-copy'
import { GhSignedOutLine, useGhSignedOutHost } from './GhSignedOutLine'

const noNewInstalls = new Set<string>()
/** The default is one of the bots turned on for GitHub. */
function DefaultBotPicker({
  hostId,
  defaultBotId,
  userId
}: {
  hostId: ExecutionHostId
  defaultBotId: string | null
  /** The linked GitHub user whose default this is; none for an older cloud's one link. */
  userId: string | undefined
}): React.JSX.Element {
  const t = useTranslate()
  const hostName = useBotHostLabel(hostId)
  // The host's account, so only its own bots.
  const bots = useHostBots(hostId).filter((bot) => bot.github)
  const choose = async (botId: string | null): Promise<void> => {
    const result = await botGitHubCalls(hostId).setDefaultBot({ botId, userId })
    if (!result.ok) {
      toast.error(botGitHubErrorMessage(result.error, hostName))
    }
    await refreshAfterConnectorConnect('github', hostId)
  }

  return (
    <ConnectorDefaultBotPicker
      bots={bots}
      defaultBotId={defaultBotId}
      ariaLabel={t('bots.github.account.defaultBot', 'Default bot for my requests')}
      askEachTimeLabel={t('bots.github.explicitOnly', 'Require a bot name')}
      otherComputerLabel={t('bots.github.account.otherComputer', 'A bot on another computer')}
      onChoose={choose}
    />
  )
}

/** One linked GitHub user: its default agent, or the install it lacks, and Reconnect and Disconnect. */
function GitHubLoginRow({
  hostId,
  hostName,
  login,
  userId,
  command,
  installations,
  installUrl
}: {
  installations: ConnectorGitHubInstallation[]
  command?: string
  hostId: ExecutionHostId
  hostName: string | null
  login: ConnectorGitHubLinkedAccount
  /** Sent to the cloud only when it links several users; an older one has just this one. */
  userId: string | undefined

  installUrl: string
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const connect = useConnectorConnect(hostId, 'github')
  const pagesOpen = useBotHostPagesOpen(hostId)
  const bots = useHostBots(hostId)
  const bot = bots.find(({ id }) => id === login.defaultBotId) ?? bots[0]
  const followInstall = (): void => {
    awaitGitHubChange(hostId, undefined, GITHUB_INSTALL_FOLLOW)
  }
  const installed = installations.length > 0
  const finishLabel = installed
    ? t('bots.connectors.addGitHubAccess', 'Add repositories or organizations')
    : t('bots.github.connection.finishSetup', 'Finish setup')

  const unlink = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('bots.github.account.unlinkTitle', 'Disconnect {{login}} from bots?', {
        login: login.login
      }),
      description: t(
        'bots.github.account.unlinkNote',
        'This disconnects the account from bots. If it is the last GitHub account, all bots here lose their GitHub people and event wakes.'
      ),
      confirmLabel: t('bots.github.account.unlink', 'Disconnect account'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return
    }
    const result = await botGitHubCalls(hostId).unlink({ userId, removeFromBots: true })
    if (!result.ok) {
      toast.error(botGitHubErrorMessage(result.error, hostName))
    }
    await refreshAfterConnectorConnect('github', hostId)
  }
  const reconnect = (): void =>
    void startConnectorConnect(hostId, 'github', { switchAccount: true })

  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-sm font-medium">
          {t('bots.github.account.linkedAs', 'Linked as {{login}}', { login: login.login })}
        </p>
        {!installed ? (
          <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
            <span className={STATUS_DOT_CLASSES.attention} aria-hidden />
            {t('settings.bots.githubStatus.notInstalled', 'Orca not installed')}
          </p>
        ) : (
          <p className="truncate text-xs text-muted-foreground">
            {hostName
              ? t('bots.github.account.linkedOnHost', 'Linked to {{host}}’s Orca account', {
                  host: hostName
                })
              : t('bots.github.account.linked', 'Linked to this Orca account')}
          </p>
        )}
      </div>
      {command && installed && (
        <DefaultBotPicker hostId={hostId} defaultBotId={login.defaultBotId} userId={login.userId} />
      )}
      {!isPairedWebClientWindow() &&
        pagesOpen &&
        connect.status !== 'waiting' &&
        (bot ? (
          <ConnectorPageBrowserPicker
            bot={bot}
            url={installUrl}
            service="GitHub"
            label={finishLabel}
            choices={connectorBrowserChoices('cloud', { hostId })}
            size="sm"
            className="w-auto shrink-0"
            onOpened={followInstall}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              if (await openConnectorPageByDefault('cloud', null, installUrl)) {
                followInstall()
              }
            }}
          >
            {finishLabel}
          </Button>
        ))}
      {isPairedWebClientWindow() || !pagesOpen ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={connect.status === 'waiting'}
          onClick={reconnect}
        >
          {t('bots.github.account.reconnect', 'Reconnect')}
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={connect.status === 'waiting'}
        onClick={() => void unlink()}
      >
        {t('bots.github.account.unlink', 'Disconnect account')}
      </Button>
      <div className="w-full space-y-2">
        <BotConnectorDetails
          rows={[
            {
              label: t('bots.github.setup.repositories', 'Repositories'),
              value: installed ? (
                <GitHubRepositoryGroups
                  installations={installations}
                  newInstalls={noNewInstalls}
                  editor={repositoryEditor(hostId, login.userId)}
                />
              ) : (
                t('bots.github.emptyScope', 'No repositories synced for this account.')
              )
            }
          ]}
        />
        {command && installed && (
          <p className="text-xs text-muted-foreground">
            {t(
              'bots.github.dispatchNote',
              'Only GitHub bots on this host are listed. Start your own issue or PR comment with {{command}}: followed by a request for the default bot, or {{command}} bot-name followed by a request for a specific bot.',
              { command }
            )}
          </p>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refreshAfterConnectorConnect('github', hostId)}
        >
          {t('bots.github.refreshScope', 'Refresh repositories')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Settings › Integrations › GitHub: the one place GitHub is signed in and the Orca app installed, and the
 * GitHub users a host's Orca account is linked as, each with its default agent. `hostName` names a
 * paired server; null is this computer.
 */
export function GitHubAccountSettings({
  hostId,
  hostName
}: {
  hostId: ExecutionHostId
  hostName: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const view = useBotGitHub(hostId)
  const connect = useConnectorConnect(hostId, 'github')
  const pagesOpen = useBotHostPagesOpen(hostId)
  const section = useGitHubSettingsTarget(
    hostId,
    view.status !== 'loading' && view.status !== 'off'
  )
  const ghHost = useGhSignedOutHost(hostId, view)

  // Until the cloud has GitHub, the Connectors list says "Coming soon".
  if (view.status === 'off' || view.status === 'loading') {
    return null
  }
  const logins = view.status === 'ready' ? gitHubLinkedAccounts(view.github) : []
  const several = logins.length > 1
  const header = (
    <SettingsSubsectionHeader
      title={t('bots.github.account.title', 'GitHub event wakes')}
      description={
        hostName
          ? several
            ? t(
                'bots.github.account.descriptionOnHostPlural',
                'The GitHub users {{host}}’s bots work as and are owned by.',
                { host: hostName }
              )
            : t(
                'bots.github.account.descriptionOnHost',
                'The GitHub user {{host}}’s bots work as and are owned by.',
                { host: hostName }
              )
          : several
            ? t(
                'bots.github.account.descriptionPlural',
                'Your GitHub accounts, so your bots know which comments are yours.'
              )
            : t(
                'bots.github.account.description',
                'Your GitHub account, so your bots know which comments are yours.'
              )
      }
    />
  )
  if (view.status === 'failed') {
    return (
      <section ref={section} className="space-y-3">
        {header}
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {connect.status === 'linked'
              ? botGitHubErrorMessage('github_refresh', hostName)
              : botGitHubErrorMessage(view.error, hostName)}
          </p>
          {connect.status === 'waiting' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => cancelConnectorConnect(hostId, 'github')}
            >
              {t('bots.share.cancelSignIn', 'Cancel sign-in')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => void refreshAfterConnectorConnect('github', hostId)}
          >
            {t('bots.github.setup.retry', 'Try again')}
          </Button>
        </div>
      </section>
    )
  }
  const { accounts, installUrl } = view.github
  const canSignIn = !isPairedWebClientWindow() && pagesOpen
  const waiting = connect.status === 'waiting'
  // GitHub is signed in and installed here, once; each bot then only picks what wakes it.
  const signIn = (): void =>
    void startConnectorConnect(hostId, 'github', {
      switchAccount: logins.length > 0
    })
  const installed = logins.some((login) => login.installations.length > 0)
  return (
    <section ref={section} className="space-y-3">
      {header}
      {ghHost ? <GhSignedOutLine host={ghHost} /> : null}
      {logins.length > 0 ? (
        <div className="divide-y divide-border rounded-md border border-border">
          {logins.map((login) => (
            <GitHubLoginRow
              key={login.userId}
              hostId={hostId}
              hostName={hostName}
              login={login}
              installations={view.github.installations.filter((i) =>
                login.installations.includes(i.installationId)
              )}
              userId={accounts ? login.userId : undefined}
              installUrl={installUrl}
              command={view.github.commentCommand}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {isPairedWebClientWindow()
            ? t(
                'bots.github.account.linkFromApp',
                'Link GitHub from Orca on a computer paired to {{host}}.',
                { host: hostName ?? '' }
              )
            : t(
                'bots.github.account.signInOnce',
                'Connect GitHub for bot events. In your browser, select repositories and authorize the GitHub App.'
              )}
        </p>
      )}
      {waiting || (canSignIn && (logins.length === 0 || accounts || installed)) ? (
        <div className="flex flex-wrap items-center gap-2">
          {logins.length === 0 ? (
            <Button size="sm" disabled={waiting} onClick={signIn}>
              {t('bots.github.account.signIn', 'Sign in with GitHub')}
            </Button>
          ) : accounts ? (
            <Button size="sm" variant="outline" disabled={waiting} onClick={signIn}>
              {t('bots.github.connection.addAccount', 'Add another GitHub account')}
            </Button>
          ) : null}
          {waiting ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => cancelConnectorConnect(hostId, 'github')}
            >
              {t('bots.share.cancelSignIn', 'Cancel sign-in')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {waiting ? (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="text-xs text-muted-foreground">
            {t('bots.github.connect.waiting', 'Finish signing in to GitHub in your browser…')}
          </span>
        </div>
      ) : null}
      {connect.status === 'failed' ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {botGitHubErrorMessage(connect.error, hostName)}
          </p>
          {canSignIn ? (
            <Button size="sm" variant="outline" onClick={signIn}>
              {t('bots.github.setup.retry', 'Try again')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
