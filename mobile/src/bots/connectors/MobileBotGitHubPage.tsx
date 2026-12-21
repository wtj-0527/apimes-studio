// One GitHub org's page in Connectors (or GitHub as a whole until it is linked and installed): the
// desktop's BotGitHubCard with GitHubAccountSettings' default bot. Signing in and installing happen
// once, in Settings › Bots on the computer; until then this page's settings are grayed.
import type { ConnectorAccess } from '../../../../src/shared/bots/connector-access'
import { MobileConnectorAccessLine } from './MobileConnectorAccessLine'
import { saveRemovingMembers } from '../bot-sheet-operations'
import { gitHubAskExample } from '../../../../src/shared/bots/github-ask'
import { BOT_CONNECTOR_NAMES } from '../../../../src/shared/bots/bot-templates'
import { useRef, useState, type ReactNode } from 'react'
import { BookMarked, Ellipsis, Unlink } from 'lucide-react-native'
import {
  botMemberSource,
  botMembersFrom,
  gitHubMembersOf,
  type BotMember
} from '../../../../src/shared/bot-types'
import {
  gitHubLinkedAccounts,
  type RepositoryRequest,
  type ConnectorGitHubInstallation
} from '../../../../src/shared/connector-bot-github-contract'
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
import type { PhoneBot } from '../host-bots-operations'
import type { BotAccessRequests } from '../use-bot-access-requests'
import { TextField } from '../../components/composer-input/TextField'
import { createGitHubRepositoryRuleHook } from '../../../../src/shared/bots/use-github-repository-rule'
import {
  gitHubSetRepositoryRule,
  gitHubSetDefaultBot,
  gitHubUnlink
} from './bot-connector-account-operations'
import { slackCall } from './bot-slack-operations'
import { ConnectorDefaultBotPage, useConnectorPeople } from './MobileConnectorAccountParts'
import {
  connectorAccountErrorMessage,
  gitHubGlobalFirstNote
} from './mobile-connector-account-copy'
import type { PhoneGitHubView } from './use-phone-connector-account'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

const useGitHubRepositoryRule = createGitHubRepositoryRuleHook(useState)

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
  removeMember: (member: BotMember) => void
  onBack: () => void
}) {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { bot, installation, github, hostName } = props
  const [menuOpen, setMenuOpen] = useState(false)
  const menuAnchor = useRef(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [pickingDefault, setPickingDefault] = useState(false)
  const [busy, setBusy] = useState(false)
  const state = github.view.status === 'ready' ? github.view.value : null
  // The linked user who sees this org, as the desktop's gitHubLoginFor; else the first.
  const accounts = state ? gitHubLinkedAccounts(state) : []
  const account =
    accounts.find(
      (entry) => installation && entry.installations.includes(installation.installationId)
    ) ??
    accounts[0] ??
    null
  const ready = account !== null && (state?.installations.length ?? 0) > 0
  const people = useConnectorPeople({
    bot,
    accessBot: props.accessBot,
    people: installation
      ? gitHubMembersOf(bot.members, installation.installationId)
      : botMembersFrom(bot.members, 'github'),
    requests: [],
    access: props.access,
    // Grayed until GitHub is signed in and installed in Settings › Bots on the computer.
    online: props.online && (ready || state === null),
    removeMember: props.removeMember
  })
  useBackClaim(() => {
    if (!people.dismiss() && !confirmRemove && !pickingDefault) {
      props.onBack()
    }
    setConfirmRemove(false)
    setPickingDefault(false)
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
  if (pickingDefault && account && askExample) {
    return (
      <ConnectorDefaultBotPage
        noneLabel={t('bots.github.explicitOnly', 'Require a bot name')}
        bots={props.hostBots.filter((other) => other.github !== null)}
        current={account.defaultBotId}
        online={props.online}
        banner={props.banner}
        onBack={() => setPickingDefault(false)}
        onPick={(botId) => {
          setPickingDefault(false)
          const client = props.client
          if (client) {
            void slackCall(
              () =>
                gitHubSetDefaultBot.request(
                  client,
                  { botId, userId: account.userId },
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
      <ConfirmContent
        title={t('bots.slack.connection.removeFromTitle', 'Remove {{name}} from {{place}}?', {
          name: bot.name,
          place
        })}
        message={t(
          'bots.github.connection.removeNote',
          'People can no longer ask it on GitHub, and its GitHub people are cleared. The Orca app stays installed.'
        )}
        confirmLabel={t('bots.github.connection.removeConfirm', 'Remove')}
        destructive
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false)
          const removed = [
            ...(bot.github?.removedInstallationIds ?? []),
            ...(installation ? [installation.installationId] : [])
          ]
          const left = (state?.installations ?? []).filter(
            (entry) => !removed.includes(entry.installationId)
          )
          setBusy(true)
          // The last org takes GitHub off the bot, as the desktop does.
          const partial = installation && left.length > 0
          void saveRemovingMembers(
            props.save,
            bot.members.filter(
              (member) =>
                botMemberSource(member) === 'github' &&
                (!partial || member.workspaceId === installation.installationId)
            ),
            partial ? { github: { removedInstallationIds: removed } } : { github: null }
          ).then((saved) => {
            setBusy(false)
            if (saved) {
              props.onBack()
            }
          })
        }}
      />
    )
  }

  const defaultBot = account?.defaultBotId
    ? (props.hostBots.find((other) => other.id === account.defaultBotId)?.name ??
      t('bots.connect.otherComputer', 'A bot on another computer'))
    : t('bots.github.explicitOnly', 'Require a bot name')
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
  const accountMenu = account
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
      {state && !ready ? (
        <SettingsNote>{gitHubGlobalFirstNote(state, hostName, t)}</SettingsNote>
      ) : null}
      {account ? (
        <SettingsSection title={t('bots.connect.account', 'Account')}>
          <ListRow title={t('bots.connect.linkedAs', 'Linked as')} value={`@${account.login}`} />
          {askExample && othersOnGitHub.length > 0 && (
            <ListRow
              title={t('bots.github.ask.unnamedRow', 'Answers when no bot is named')}
              value={defaultBot}
              navigates
              disabled={!props.online}
              onPress={() => setPickingDefault(true)}
            />
          )}
        </SettingsSection>
      ) : null}
      {installation ? (
        <SettingsSection
          title={t('bots.github.setup.repositories', 'Repositories')}
          separatorInset={LIST_LEADING_INSET}
        >
          {repositories.map((repo) => {
            const name = typeof repo === 'string' ? repo : repo.fullName
            if (typeof repo === 'string' || !account || !repo.repoId || repo.rule === undefined) {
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
      {bot.github ? (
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

function RepositoryRow(props: {
  name: string
  bots: readonly PhoneBot[]
  scope: RepositoryRequest
  online: boolean
  save: (request: RepositoryRequest) => Promise<boolean>
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const editor = useGitHubRepositoryRule(props.bots, props.scope, props.save)
  const inherit = t('bots.github.inherit', 'Use account rules')
  const label = t('bots.github.repoBot', 'Repository bot')
  return (
    <>
      <ListRow
        title={props.name}
        leading={<BookMarked size={18} color={colors.textSecondary} />}
        value={
          props.scope.rule
            ? (props.bots.find((b) => b.id === props.scope.rule?.botId)?.name ?? label)
            : inherit
        }
        onPress={() => editor.setOpen(!editor.open)}
      />
      {editor.open && (
        <>
          {[{ id: null, name: inherit }, ...editor.choices].map((choice) => (
            <ListRow
              key={choice.id ?? 'inherit'}
              title={choice.name}
              selected={editor.botId === choice.id}
              accessibilityRole="radio"
              onPress={() => editor.choose(choice.id)}
            />
          ))}
          {editor.botId && (
            <TextField
              label={t(
                'bots.github.repoUsers',
                'Only me unless GitHub user IDs are added (comma-separated, up to 50)'
              )}
              value={editor.ids}
              onChangeText={editor.setIds}
              autoCorrect={false}
              editable={!editor.busy}
            />
          )}
          <ListRow
            accent
            title={t('common.save', 'Save')}
            disabled={!props.online || editor.busy || !editor.valid}
            onPress={() => void editor.submit()}
          />
        </>
      )}
    </>
  )
}
