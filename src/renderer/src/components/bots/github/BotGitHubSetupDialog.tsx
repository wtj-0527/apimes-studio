import React, { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { refreshBotGitHub, useBotGitHub } from '@/lib/bot-github-state'
import {
  closeGitHubInstall,
  type GitHubInstallRecord,
  markGitHubTurnedOn
} from '@/lib/bot-github-install-record'
import { updateBot } from '@/lib/bot-catalog'
import { useConnectorConnect } from '@/lib/connector-connect-state'
import { BotHostSignInButton } from '../hosts/BotHostSignInButton'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import type { Bot } from '../../../../../shared/bot-types'
import {
  type ConnectorGitHubInstallation,
  gitHubLinkedAccounts
} from '../../../../../shared/connector-bot-github-contract'
import { signedOutHere } from '@/lib/host-copy/bot-host-copy'
import { BOT_SLACK_DESKTOP_ERRORS } from '../../../../../shared/connector-bot-slack-contract'
import { botErrorMessage } from '../core/bot-presentation'
import {
  OrcaCloudSignInDialogBody,
  OrcaCloudSignInGate,
  orcaCloudSignInReason
} from '../connectors/orca-cloud-sign-in'
import { ConnectorSetupHeader, connectorSetupFor } from '../connectors/connector-connect-parts'
import { botGitHubErrorMessage, gitHubGlobalFirstMessage, gitHubPushesAs } from './bot-github-copy'
import { GitHubTryItPreview } from './GitHubTryItPreview'
import { useOtherGitHubBots } from './GitHubAskSection'
import { GitHubLinkedPeople } from './GitHubLinkedPeople'
import { GitHubSetupCorner, GitHubSignedInLine } from './github-setup-header'
import { botGitHubSetupStep } from './github-setup-step'
import {
  GitHubInstalledRepositories,
  useGitHubInstallDismiss,
  useGitHubInstallTrip
} from './github-install-trip'

const GITHUB = { id: 'github', Icon: GitHubIcon } as const

function BotGitHubSetupFlow({
  bot,
  record,
  title,
  onSignInStart
}: {
  bot: Bot
  record: GitHubInstallRecord
  /** The dialog's title while setting up; done says the bot is on GitHub. */
  title: string
  onSignInStart: (attempt: Promise<void>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const view = useBotGitHub(bot.hostId)
  const connect = useConnectorConnect(bot.hostId, 'github')
  const [saving, setSaving] = useState(false)
  const on = record.turnedOn || bot.github !== null
  const step = botGitHubSetupStep(view, connect, on)
  const hostName = useBotHostLabel(bot.hostId)
  const othersOnGitHub = useOtherGitHubBots(bot)
  const trip = useGitHubInstallTrip(record)

  const turnOn = async (): Promise<void> => {
    setSaving(true)
    try {
      await updateBot(bot, { github: {} })
      markGitHubTurnedOn()
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const cancelButton = (
    <Button variant="outline" onClick={closeGitHubInstall}>
      {t('bots.github.setup.cancel', 'Cancel')}
    </Button>
  )
  const intlLocale = useIntlLocale()
  const logins = view.status === 'ready' ? gitHubLinkedAccounts(view.github) : []
  // Who is signed in is changed only in Settings › Bots › GitHub, so no "Not you?" here.
  const signedIn = (login: string): React.JSX.Element => (
    <GitHubSignedInLine
      who={
        logins.length > 1
          ? new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(
              logins.map((entry) => `@${entry.login}`)
            )
          : `@${login}`
      }
      onNotYou={null}
    />
  )
  const installed = (step: {
    kind: 'turn-on' | 'done'
    installations: ConnectorGitHubInstallation[]
  }): React.JSX.Element => (
    <GitHubInstalledRepositories
      installations={step.installations}
      trip={trip}
      compact={step.kind === 'done'}
    />
  )

  // This computer's sign-in lapsed while open: the same ask, then setup again. A server's failed
  // step signs in that server instead.
  if (step.kind === 'failed' && signedOutHere(step, hostName)) {
    return (
      <OrcaCloudSignInDialogBody
        title={title}
        reason={orcaCloudSignInReason('github')}
        onCancel={closeGitHubInstall}
        onSignedIn={() => refreshBotGitHub(bot.hostId)}
        onSignInStart={onSignInStart}
      />
    )
  }
  const signedInStep = step.kind === 'turn-on' || step.kind === 'done'
  const header = (
    <ConnectorSetupHeader
      connector={GITHUB}
      title={
        step.kind === 'done'
          ? t('bots.github.setup.isOn', '{{name}} is on GitHub', { name: bot.name })
          : title
      }
      intro={connectorSetupFor(bot, hostName)}
      line={signedInStep ? signedIn(step.login) : undefined}
      done={step.kind === 'done'}
      bare
      corner={<GitHubSetupCorner minimize={false} onEnd={closeGitHubInstall} />}
    />
  )
  const body = ((): React.JSX.Element => {
    switch (step.kind) {
      case 'checking':
        return (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('bots.github.setup.checking', 'Checking GitHub…')}
          </p>
        )
      case 'failed':
        return (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {botGitHubErrorMessage(step.code, hostName)}
            </p>
            <DialogFooter>
              {step.code === 'github_off' ? (
                <Button variant="outline" onClick={closeGitHubInstall}>
                  {t('bots.github.setup.close', 'Close')}
                </Button>
              ) : (
                cancelButton
              )}
              {step.code === BOT_SLACK_DESKTOP_ERRORS.signedOut ? (
                <BotHostSignInButton bot={bot} onClose={closeGitHubInstall} />
              ) : step.code === 'github_off' ? null : (
                <Button onClick={() => void refreshBotGitHub(bot.hostId)}>
                  {t('bots.github.setup.retry', 'Try again')}
                </Button>
              )}
            </DialogFooter>
          </div>
        )
      case 'connect':
      case 'waiting':
      case 'install':
        // GitHub is signed in and installed once, in Settings › Bots › GitHub; a bot only uses it.
        return (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {gitHubGlobalFirstMessage(step, hostName)}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={closeGitHubInstall}>
                {t('bots.github.setup.close', 'Close')}
              </Button>
            </DialogFooter>
          </div>
        )
      case 'turn-on':
        return (
          <div className="space-y-4">
            {installed(step)}
            <section>
              <GitHubLinkedPeople bot={bot} />
            </section>
            <DialogFooter>
              {cancelButton}
              <Button disabled={saving} onClick={() => void turnOn()}>
                {t('bots.github.setup.add', 'Add')}
              </Button>
            </DialogFooter>
          </div>
        )
      case 'done':
        // Who can ask is edited later in the GitHub connector's settings (BotGitHubCard), not here.
        return (
          <div className="space-y-4">
            <div className="space-y-2">
              <GitHubTryItPreview
                github={view.status === 'ready' ? view.github : undefined}
                alone={othersOnGitHub.length === 0}
                bot={bot}
                login={step.login}
                userId={step.userId}
              />
              <p className="text-xs text-muted-foreground">{gitHubPushesAs(bot, hostName)}</p>
            </div>
            {installed(step)}
            <DialogFooter>
              <Button onClick={closeGitHubInstall}>{t('bots.github.setup.finish', 'Done')}</Button>
            </DialogFooter>
          </div>
        )
    }
  })()
  return (
    <>
      {header}
      {body}
    </>
  )
}

/** "Add connector → GitHub": one browser trip signs in and installs the Orca app, then the bot is turned on.
 *  Rendered from the saved record: minimizing closes it, overlay and all, and Expand builds it again. */
export function BotGitHubSetupDialog({
  bot,
  record
}: {
  bot: Bot
  record: GitHubInstallRecord
}): React.JSX.Element {
  const t = useTranslate()
  const open = record.surface === 'dialog'
  const { dismiss, ...orcaSignIn } = useGitHubInstallDismiss(record)
  const title = record.wasOn
    ? t('bots.github.setup.titleOn', '{{name}} in GitHub', { name: bot.name })
    : t('bots.github.setup.addTitle', 'Add {{name}}', { name: bot.name })
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : dismiss())}>
      {/* It ends on who signed in and who gets access: a trust decision. */}
      <DialogContent
        surface="security"
        size="form"
        showCloseButton={false}
        className="sm:max-w-[440px]"
        // Focus lands on the dialog, not a button, so a mouse-opened dialog shows no focus ring.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
      >
        {open ? (
          <div className="flex min-w-0 flex-col gap-4">
            <OrcaCloudSignInGate
              {...orcaSignIn}
              hostId={bot.hostId}
              title={title}
              reason={orcaCloudSignInReason('github')}
              onCancel={closeGitHubInstall}
              resume={() => refreshBotGitHub(bot.hostId)}
              corner={
                record.waiting ? (
                  <GitHubSetupCorner minimize onEnd={closeGitHubInstall} />
                ) : undefined
              }
            >
              <BotGitHubSetupFlow bot={bot} record={record} title={title} {...orcaSignIn} />
            </OrcaCloudSignInGate>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
