import type { gitHubLinkedAccounts } from '../../../../src/shared/connector-bot-github-contract'
import { ListRow } from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { SettingsSection } from '../../settings/settings-screen-frame'
import type { PhoneBot } from '../core/host-bots-operations'

/** The linked GitHub user, and the bot that answers their requests by default. */
export function GitHubAccountSection({
  account,
  hostBots,
  online,
  notInstalled,
  onPickDefault,
  onUnlink
}: {
  account: ReturnType<typeof gitHubLinkedAccounts>[number]
  hostBots: readonly PhoneBot[]
  online: boolean
  /** Other users reach an installation, this one none; the page says so when nobody does. */
  notInstalled: boolean
  /** Null while the default is the owner's to pick, or no other bot here is on GitHub. */
  onPickDefault: (() => void) | null
  onUnlink: (() => void) | null
}) {
  const t = useMobileTranslation()
  const defaultBot = account.defaultBotId
    ? (hostBots.find((other) => other.id === account.defaultBotId)?.name ??
      t('bots.connect.otherComputer', 'A bot on another computer'))
    : t('bots.github.explicitOnly', 'Require a bot name')
  return (
    <SettingsSection title={t('bots.connect.account', 'Account')}>
      <ListRow
        title={t('bots.connect.linkedAs', 'Linked as')}
        subtitle={
          notInstalled
            ? t('settings.bots.githubStatus.notInstalled', 'APIMes not installed')
            : undefined
        }
        value={`@${account.login}`}
      />
      {onPickDefault ? (
        <ListRow
          title={t('bots.github.ask.unnamedRow', 'Answers when no bot is named')}
          value={defaultBot}
          navigates
          disabled={!online}
          onPress={onPickDefault}
        />
      ) : null}
      {onUnlink ? (
        <ListRow
          title={t('bots.github.account.unlink', 'Unlink GitHub account')}
          destructive
          disabled={!online}
          accessibilityRole="button"
          onPress={onUnlink}
        />
      ) : null}
    </SettingsSection>
  )
}
