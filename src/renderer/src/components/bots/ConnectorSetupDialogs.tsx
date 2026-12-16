import React, { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { botTarget } from '@/lib/bot-hosts'
import { toast } from 'sonner'
import { openGitHubInstall } from '@/lib/bot-github-install-record'
import type { BotConnectorId } from './AddConnectorDialog'
import { refreshGoogle } from './google/google-connect-client'
import {
  answerGoogleSetup,
  startGoogleSetupInChat
} from './google/setup-cards/google-setup-run-store'
import { botErrorMessage } from './bot-presentation'
import { readBotHostConnectorAccess } from '@/lib/bot-catalog-snapshot'
import { connectorPlanBlocks } from './connector-plan/connector-plan-copy'
import { ConnectorPlanDialog } from './connector-plan/ConnectorPlanNotice'
import { handOffConnectorSetup } from './connector-setup-handoff'
import { useOwnedDiscordSetup } from './discord/DiscordSetupMount'
import { useOwnedSlackSetup } from './slack/slack-setup-request'
import { openTelegramSetup } from './telegram/TelegramSetupMount'
import type { Bot } from '../../../../shared/bot-types'
import { googleBotConnectState } from '../../../../shared/google/google-bot-connect-state'

const BotLinearSetupDialog = lazy(() =>
  import('./linear/BotLinearSetupDialog').then((module) => ({
    default: module.BotLinearSetupDialog
  }))
)
const BotLarkSetupDialog = lazy(() =>
  import('./lark/BotLarkSetupDialog').then((module) => ({
    default: module.BotLarkSetupDialog
  }))
)
const GoogleAccountsDialog = lazy(() =>
  import('./google/GoogleAccountsChoice').then((module) => ({
    default: module.GoogleAccountsDialog
  }))
)
const GoogleHostChoiceDialog = lazy(() =>
  import('./google/GoogleHostChoiceDialog').then((module) => ({
    default: module.GoogleHostChoiceDialog
  }))
)

/** Each account connector's own setup, as Add connector opens it; `start` opens one. `workspace`:
 *  the org or workspace asked for, e.g. by a chat card. */
export function useConnectorSetup(bot: Bot): {
  start: (connector: BotConnectorId, options?: { workspace?: string }) => void
  dialogs: React.JSX.Element
} {
  const [setupOpen, setSetupOpen] = useState<
    BotConnectorId | 'google-accounts' | 'github-plan' | null
  >(null)
  const openSlackSetup = useOwnedSlackSetup(bot)
  const openDiscordSetup = useOwnedDiscordSetup(bot)
  const start = (connector: BotConnectorId, _options: { workspace?: string } = {}): void => {
    if (handOffConnectorSetup(bot, connector)) {
      return
    }
    if (connector === 'google') {
      void refreshGoogle(botTarget(bot)).then((view) => {
        const host =
          view.status === 'ready'
            ? googleBotConnectState({
                allowed: bot.google === true,
                client: view.google.client,
                accounts: view.google.accounts
              }).host
            : 'no-app'
        if (host === 'connected') {
          setSetupOpen('google-accounts')
        } else if (host === 'no-app') {
          setSetupOpen('google')
        } else {
          // The app is here: only the owner's sign-in is left, on the setup's own sign-in card.
          void startGoogleSetupInChat(bot, 'add-connector')
            .then(() => answerGoogleSetup(bot, 'path', ['import']))
            .catch((error: unknown) => toast.error(botErrorMessage(error)))
        }
      })
      return
    }
    // APIMes: GitHub needs the host's Studio subscription; without it, why and how to get it.
    if (connector === 'github' && connectorPlanBlocks(readBotHostConnectorAccess(bot.hostId))) {
      setSetupOpen('github-plan')
      return
    }
    // Signing in and installing are done once in Settings › Bots › GitHub; the setup only turns the
    // bot on for what is installed there, or says to sign in there first.
    if (connector === 'github') {
      openGitHubInstall(bot)
      return
    }
    if (connector === 'slack') {
      openSlackSetup()
      return
    }
    if (connector === 'discord') {
      openDiscordSetup()
      return
    }
    if (connector === 'telegram') {
      openTelegramSetup(bot)
      return
    }
    setSetupOpen(connector)
  }
  const dialogs = (
    <Suspense fallback={null}>
      {setupOpen === 'linear' ? (
        <BotLinearSetupDialog
          bot={bot}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'linear' : null)}
        />
      ) : null}
      {setupOpen === 'lark' ? (
        <BotLarkSetupDialog
          bot={bot}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'lark' : null)}
        />
      ) : null}
      {setupOpen === 'google-accounts' ? (
        <GoogleAccountsDialog
          bot={bot}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'google-accounts' : null)}
        />
      ) : null}
      {setupOpen === 'github-plan' ? (
        <ConnectorPlanDialog
          hostId={bot.hostId}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'github-plan' : null)}
        />
      ) : null}
      {setupOpen === 'google' ? (
        <GoogleHostChoiceDialog
          bot={bot}
          open
          onOpenChange={(next) => setSetupOpen(next ? 'google' : null)}
        />
      ) : null}
    </Suspense>
  )
  return { start, dialogs }
}
