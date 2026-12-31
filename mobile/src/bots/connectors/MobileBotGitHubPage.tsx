// One GitHub org's page in Connectors (or GitHub as a whole until it is linked and installed): the
// desktop's BotGitHubCard with GitHubAccountSettings' default bot. Signing in and installing happen
// once, in Settings › Bots on the computer; until then this page's settings are grayed.
import { saveRemovingMembers } from '../core/bot-sheet-operations'
import { BOT_CONNECTOR_NAMES } from '../../../../src/shared/bots/create/bot-templates'
import { useRef, useState, type ReactNode } from 'react'
import { Ellipsis, Unlink, BookMarked } from '../../components/icons/app-icons'
import {
  botMemberSource,
  botMembersFrom,
  gitHubMembersOf,
  type BotMember
} from '../../../../src/shared/bot-types'
import {
  gitHubLinkedAccounts,
  gitHubUserFor,
  type ConnectorGitHubInstallation,
  type ConnectorGitHubState
} from '../../../../src/shared/connector-bot-github-contract'
import { botMemberAvatarUrl } from '../../../../src/shared/bots/avatars/bot-member-avatar-url'
import type { BotUpdateParams } from '../../../../src/shared/rpc-contract/bots-params'
import { ListRow, LIST_LEADING_INSET } from '../../components/list/ListGroup'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { PullDownMenu } from '../../components/nav-bar/PullDownMenu'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { ConfirmContent } from '../../components/sheets/ConfirmModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useBackClaim } from '../../navigation/use-back-claim'
import { SettingsNote, SettingsSection } from '../../settings/settings-screen-frame'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { PhoneBot } from '../core/host-bots-operations'
import type { TeammateConnection } from './use-teammate-connection'
import type { BotAccessRequests } from '../access/use-bot-access-requests'
import {
  gitHubSetDefaultBot,
  gitHubUnlink,
  gitHubSetRepositoryRule
} from './bot-connector-account-operations'
import { slackCall } from './bot-slack-operations'
import { ConnectorDefaultBotPage, useConnectorPeople } from './MobileConnectorAccountParts'
import {
  connectorAccountErrorMessage,
  gitHubGlobalFirstNote
} from './mobile-connector-account-copy'
import type { PhoneGitHubView } from './use-phone-connector-account'
import type { ConnectorAccess } from '../../../../src/shared/bots/connector-access'
import { MobileConnectorAccessLine } from './MobileConnectorAccessLine'
import { gitHubAskExample } from '../../../../src/shared/bots/github-ask'
import { MobileGitHubRepositories, repositoryIds } from './MobileGitHubRepositories'
import { GitHubAccountSection } from './MobileBotGitHubSections'
import { RepositoryRow } from './MobileGitHubRepositoryRule'
import { gitHubMissingEvents } from '../../../../src/shared/apimes/github-missing-events'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

/** Off this org: the owner saves the bot, a teammate asks the host. */
function RemoveGitHubConfirm(
  props: Pick<
    Parameters<typeof MobileBotGitHubPage>[0],
    'bot' | 'installation' | 'save' | 'setConnection' | 'onBack'
  > & {
    state: ConnectorGitHubState | null
    place: string
    onClose: () => void
    setBusy: (busy: boolean) => void
  }
) {
  const t = useMobileTranslation()
  const { bot, installation, setConnection, state, place } = props
  const teammate = Boolean(bot.shareViewer)
  const removed = [
    ...(bot.github?.removedInstallationIds ?? []),
    ...(installation ? [installation.installationId] : [])
  ]
  // The last org takes GitHub off the bot, as the desktop does.
  const partial =
    installation && state?.installations.some((entry) => !removed.includes(entry.installationId))
  return (
    <ConfirmContent
      title={t('bots.slack.connection.removeFromTitle', 'Remove {{name}} from {{place}}?', {
        name: bot.name,
        place
      })}
      message={
        partial
          ? t(
              'bots.github.connection.removeOrgNote',
              'People in {{org}} can no longer ask it on GitHub, and its GitHub people there are cleared. The APIMes app stays installed there.',
              { org: place }
            )
          : teammate
            ? t(
                'bots.github.connection.removeLastNote',
                'People can no longer ask it on GitHub, and its GitHub people are cleared. Only the owner can bring GitHub back.'
              )
            : t(
                'bots.github.connection.removeNote',
                'People can no longer ask it on GitHub, and its GitHub people are cleared. The APIMes app stays installed.'
              )
      }
      confirmLabel={t('bots.github.connection.removeConfirm', 'Remove')}
      destructive
      onCancel={props.onClose}
      onConfirm={() => {
        props.onClose()
        props.setBusy(true)
        void (
          teammate
            ? ((installation &&
                setConnection?.({
                  source: 'github',
                  id: installation.installationId,
                  on: false
                })) ??
              Promise.resolve(false))
            : saveRemovingMembers(
                props.save,
                bot.members.filter(
                  (member) =>
                    botMemberSource(member) === 'github' &&
                    (!partial || member.workspaceId === installation.installationId)
                ),
                partial ? { github: { removedInstallationIds: removed } } : { github: null }
              )
        ).then((saved) => {
          props.setBusy(false)
          if (saved) {
            props.onBack()
          }
        })
      }}
    />
  )
}

export function MobileBotGitHubPage(props: {
  client: RpcClient | null
  bot: PhoneBot
  accessBot: Parameters<typeof useConnectorPeople>[0]['accessBot']
  /** None: GitHub as a whole, until it is linked and installed. */
  installation: ConnectorGitHubInstallation | null
  github: { view: PhoneGitHubView; refresh: () => Promise<void> }
  hostBots: readonly PhoneBot[]
  access: BotAccessRequests | null
  hostName: string
  /** APIMes: what the computer's account may use of GitHub; absent from an older host. */
  connectorAccess?: ConnectorAccess
  online: boolean
  banner: ReactNode
  showToast: (message: string, durationMs?: number) => void
  save: (updates: BotUpdateParams['updates']) => Promise<boolean>
  setConnection: TeammateConnection | null
  removeMember: (member: BotMember) => void
  onBack: () => void
}) {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { bot, installation, github, hostName, setConnection } = props
  // Signing in, linking and the default bot are the owner's.
  const teammate = Boolean(bot.shareViewer)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuAnchor = useRef(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [pickingDefault, setPickingDefault] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const state = github.view.status === 'ready' ? github.view.value : null
  const accounts = state ? gitHubLinkedAccounts(state) : []
  const account = state ? gitHubUserFor(state, installation?.installationId) : null
  // A teammate sees the one this org answers as; the rest are the owner's.
  const listed = teammate ? (account ? [account] : []) : accounts
  const picking = accounts.find((entry) => entry.userId === pickingDefault)
  const ready = account !== null && (state?.installations.length ?? 0) > 0
  const people = useConnectorPeople({
    bot,
    accessBot: props.accessBot,
    people: installation
      ? gitHubMembersOf(bot.members, installation.installationId)
      : botMembersFrom(bot.members, 'github'),
    owner: account && {
      name: account.login,
      avatarUrl: botMemberAvatarUrl({ id: account.userId, name: account.login, source: 'github' })
    },
    requests: [],
    access: props.access,
    // Grayed until GitHub is signed in and installed in Settings › Bots on the computer.
    online: props.online && (ready || state === null),
    removeMember: props.removeMember
  })
  useBackClaim(() => {
    if (!people.dismiss() && !confirmRemove && !picking) {
      props.onBack()
    }
    setConfirmRemove(false)
    setPickingDefault(null)
    return true
  })
  const place = installation?.accountLogin ?? BOT_CONNECTOR_NAMES.github
  const report = (result: { ok: true } | { ok: false; error: string }) => {
    if (!result.ok) {
      props.showToast(connectorAccountErrorMessage('github', result.error, hostName, t), 2400)
    }
    return github.refresh()
  }
  if (people.overlay) {
    return people.overlay
  }
  // Who answers a request that names no bot matters only once another bot here is on GitHub.
  const othersOnGitHub = props.hostBots.filter(
    (other) => other.id !== bot.id && other.github !== null && !other.paused
  )
  const askExample = state ? gitHubAskExample(state, bot, othersOnGitHub.length === 0) : null
  if (picking && askExample) {
    return (
      <ConnectorDefaultBotPage
        noneLabel={t('bots.github.explicitOnly', 'Require a bot name')}
        bots={props.hostBots.filter((other) => other.github !== null)}
        current={picking.defaultBotId}
        online={props.online}
        banner={props.banner}
        onBack={() => setPickingDefault(null)}
        onPick={(botId) => {
          setPickingDefault(null)
          const client = props.client
          if (client) {
            void slackCall(
              () =>
                gitHubSetDefaultBot.request(
                  client,
                  { botId, userId: picking.userId },
                  { failWhenDisconnected: true }
                ),
              gitHubSetDefaultBot.interpret
            ).then(report)
          }
        }}
      />
    )
  }
  if (confirmRemove) {
    return (
      <RemoveGitHubConfirm
        {...props}
        state={state}
        place={place}
        onClose={() => setConfirmRemove(false)}
        setBusy={setBusy}
      />
    )
  }

  const repositories = installation
    ? installation.repositories === null
      ? [
          t('bots.github.allRepositories', 'All repositories of {{account}}', {
            account: installation.accountLogin
          })
        ]
      : installation.repositories
    : []
  const unlink = (userId: string) => {
    const client = props.client
    if (!client) {
      return
    }
    void slackCall(
      () =>
        gitHubUnlink.request(
          client,
          { userId, removeFromBots: true },
          { failWhenDisconnected: true }
        ),
      gitHubUnlink.interpret
    ).then(report)
  }
  // Several users each have their own Unlink on the page.
  const accountMenu =
    account && !teammate && accounts.length === 1
      ? [
          {
            label: t('bots.github.account.unlink', 'Unlink GitHub account'),
            icon: Unlink,
            disabled: !props.online,
            onPress: () => unlink(account.userId)
          }
        ]
      : []
  return (
    <>
      <SheetHeader
        title={BOT_CONNECTOR_NAMES.github}
        subtitle={installation?.accountLogin}
        onBack={{ label: t('bots.connectors.back', 'Back to Connectors'), onPress: props.onBack }}
        trailingButtons={
          accountMenu.length > 0 ? (
            <NavBarButton
              ref={menuAnchor}
              icon={Ellipsis}
              accessibilityLabel={t('bots.connector.actions', '{{name}} actions', {
                name: BOT_CONNECTOR_NAMES.github
              })}
              onPress={() => setMenuOpen(true)}
            />
          ) : undefined
        }
      />
      {props.banner}
      {askExample && (
        <SettingsNote>
          {t(
            'bots.github.ask.wherePlain',
            'Start a comment or a line note on an issue or pull request with {{example}}',
            { example: askExample }
          )}
        </SettingsNote>
      )}
      <MobileConnectorAccessLine access={props.connectorAccess} />
      {github.view.status === 'failed' ? (
        <SettingsNote error>
          {connectorAccountErrorMessage('github', github.view.error, hostName, t)}
        </SettingsNote>
      ) : null}
      {state && !ready && !teammate ? (
        <SettingsNote>{gitHubGlobalFirstNote(state, hostName, t)}</SettingsNote>
      ) : null}
      {ready && gitHubMissingEvents(installation).length > 0 ? (
        <SettingsNote>
          {t(
            'bots.github.permission.neededPhone',
            'Some new GitHub events need a permission you haven’t agreed to yet. On the computer, open this page in Settings → Bots → Connectors to agree on GitHub.'
          )}
        </SettingsNote>
      ) : null}
      {listed.map((entry) => (
        <GitHubAccountSection
          key={entry.userId}
          account={entry}
          hostBots={props.hostBots}
          online={props.online}
          notInstalled={ready && entry.installations.length === 0}
          onPickDefault={
            !teammate && askExample && othersOnGitHub.length > 0
              ? () => setPickingDefault(entry.userId)
              : null
          }
          onUnlink={!teammate && accounts.length > 1 ? () => unlink(entry.userId) : null}
        />
      ))}
      {!teammate && state?.repoScopes && installation && repositoryIds(installation).length > 0 ? (
        <MobileGitHubRepositories
          bot={bot}
          installation={installation}
          online={props.online}
          save={props.save}
          showToast={props.showToast}
        />
      ) : installation ? (
        <SettingsSection
          title={t('bots.github.setup.repositories', 'Repositories')}
          separatorInset={LIST_LEADING_INSET}
        >
          {repositories.map((repo) => {
            const name = typeof repo === 'string' ? repo : repo.fullName
            if (
              teammate ||
              typeof repo === 'string' ||
              !account ||
              !repo.repoId ||
              repo.rule === undefined
            ) {
              return (
                <ListRow
                  key={name}
                  leading={<BookMarked size={18} color={colors.textSecondary} />}
                  title={name}
                />
              )
            }
            return (
              <RepositoryRow
                key={JSON.stringify([account.userId, installation.installationId, repo])}
                name={name}
                bots={props.hostBots}
                online={props.online}
                scope={{
                  userId: account.userId,
                  installationId: installation.installationId,
                  repoId: repo.repoId,
                  rule: repo.rule
                }}
                save={async (request) => {
                  const client = props.client
                  if (!client) {
                    return false
                  }
                  const result = await slackCall(
                    () =>
                      gitHubSetRepositoryRule.request(client, request, {
                        failWhenDisconnected: true
                      }),
                    gitHubSetRepositoryRule.interpret
                  )
                  await report(result)
                  return result.ok
                }}
              />
            )
          })}
        </SettingsSection>
      ) : null}
      {people.section}
      {bot.github && (!teammate || (installation && setConnection)) ? (
        <SettingsSection>
          <ListRow
            title={t('bots.connector.removeFrom', 'Remove from {{place}}…', { place })}
            destructive
            disabled={!props.online || busy}
            accessibilityRole="button"
            onPress={() => setConfirmRemove(true)}
          />
        </SettingsSection>
      ) : null}
      <PullDownMenu
        visible={menuOpen}
        anchorRef={menuAnchor}
        onClose={() => setMenuOpen(false)}
        groups={[accountMenu]}
      />
    </>
  )
}
