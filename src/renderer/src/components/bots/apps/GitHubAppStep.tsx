import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { readBotHostConnectorAccess, readHostBots } from '@/lib/bot-catalog-snapshot'
import { readBotGitHub, refreshBotGitHub, useBotGitHub } from '@/lib/bot-github-state'
import { startConnectorConnect, useConnectorConnect } from '@/lib/connector-connect-state'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { botErrorMessage } from '../core/bot-presentation'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { ConnectorPlanNotice } from '../connector-plan/ConnectorPlanNotice'
import { botGitHubErrorMessage } from '../github/bot-github-copy'
import { GitHubBrowserPicker } from '../github/PendingGitHubRow'
import { useOtherGitHubBots } from '../github/GitHubAskSection'
import { GitHubTryItPreview } from '../github/GitHubTryItPreview'
import { BotAppBrandLogo } from './BotAppBrandLogo'
import { BotAppBrowserWait, BotAppOutcome, BotAppStepHeader } from './BotAppStepParts'

export function GitHubAppStep({
  bot,
  workspace,
  onClose
}: {
  bot: Bot
  workspace?: string
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const access = useConnectorAccess(bot.hostId)
  const allowed = !isApimesForkActive() || (access.state === 'ok' && access.github)
  const view = useBotGitHub(bot.hostId)
  const hostName = useBotHostLabel(bot.hostId)
  const othersOnGitHub = useOtherGitHubBots(bot)
  const trip = useConnectorConnect(bot.hostId, 'github')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const started = useRef(false)
  const ready =
    view.status === 'ready' &&
    view.github.account &&
    view.github.installations.some(
      (i) => !workspace || i.accountLogin.toLowerCase() === workspace.toLowerCase()
    )
  const adding = useRef(false)
  const add = (): void => {
    if (adding.current || !allowed) {
      return
    }
    adding.current = true
    setError(null)
    const current = readHostBots(bot.hostId).find((entry) => entry.id === bot.id)
    const state = readBotGitHub(bot.hostId)
    const policy = readBotHostConnectorAccess(bot.hostId)
    if (
      !current ||
      (isApimesForkActive() && (policy.state !== 'ok' || !policy.github)) ||
      state.status !== 'ready' ||
      !state.github.account ||
      !state.github.installations.some(
        (i) => !workspace || i.accountLogin.toLowerCase() === workspace.toLowerCase()
      )
    ) {
      adding.current = false
      setError(botGitHubErrorMessage('github_refresh', hostName))
      return
    }
    const saved = current.github ? Promise.resolve(current) : updateBot(current, { github: {} })
    void saved.then(
      () => setDone(true),
      (cause: unknown) => {
        adding.current = false
        setError(botErrorMessage(cause))
      }
    )
  }
  const start = (): void => {
    setError(null)
    void startConnectorConnect(bot.hostId, 'github', {
      bot,
      onLinked: add,
      owner: botRefKey(bot),
      addAccess: workspace ? { workspace } : undefined,
      onOpened: (destination) => {
        if (destination === 'orca-browser') {
          onClose()
        }
      }
    })
  }
  useEffect(() => {
    if (!allowed || started.current || view.status !== 'ready' || trip.status === 'waiting') {
      return
    }
    started.current = true
    if (ready) {
      add()
    } else {
      start()
    }
  })
  const retry = (): void => {
    if (view.status === 'failed' || view.status === 'off') {
      started.current = false
      setError(null)
      void refreshBotGitHub(bot.hostId)
    } else if (ready) {
      add()
    } else {
      start()
    }
  }
  const logo = <BotAppBrandLogo app={{ id: 'github' }} size="lg" />
  const failure =
    error ??
    (view.status === 'failed'
      ? botGitHubErrorMessage(view.error, hostName)
      : view.status === 'off'
        ? botGitHubErrorMessage('github_off', hostName)
        : trip.status === 'failed'
          ? botGitHubErrorMessage(trip.error, hostName)
          : null)
  return (
    <>
      <BotAppStepHeader onClose={onClose} />
      {!allowed ? (
        <div className="px-6 pb-6">
          <ConnectorPlanNotice hostId={bot.hostId} />
        </div>
      ) : done ? (
        <BotAppOutcome
          logo={logo}
          badge="done"
          title={t('bots.apps.custom.done', '{{app}} is on {{bot}}', {
            app: 'GitHub',
            bot: bot.name
          })}
          line={t('bots.github.connect.connected', 'GitHub connected.')}
          actions={
            <Button size="sm" onClick={onClose}>
              {t('bots.apps.done', 'Done')}
            </Button>
          }
          footer={
            view.status === 'ready' && view.github.account ? (
              <div className="w-85 max-w-full text-left">
                <GitHubTryItPreview
                  bot={bot}
                  github={view.github}
                  alone={othersOnGitHub.length === 0}
                  login={view.github.account.login}
                  userId={view.github.account.userId}
                />
              </div>
            ) : null
          }
        />
      ) : failure ? (
        <BotAppOutcome
          logo={logo}
          badge="failed"
          title={t('bots.apps.couldNotSignIn', 'Couldn’t sign in to {{app}}', { app: 'GitHub' })}
          line={failure}
          actions={
            <>
              <Button variant="ghost" size="sm" onClick={onClose}>
                {t('bots.apps.close', 'Close')}
              </Button>
              <Button size="sm" onClick={retry}>
                {t('bots.composio.tryAgain', 'Try again')}
              </Button>
            </>
          }
        />
      ) : (
        <BotAppBrowserWait
          logo={logo}
          line={
            ready
              ? t('bots.toolApp.finishing', 'Finishing sign-in…')
              : t('bots.apps.signInAllow', 'Sign in to {{app}} and allow access.', {
                  app: 'GitHub'
                })
          }
          onClose={onClose}
          openAgainAction={
            !ready && trip.status === 'waiting' ? (
              <GitHubBrowserPicker bot={bot} size="sm" onBrowserOpen={onClose} />
            ) : undefined
          }
          onOpenAgain={ready ? undefined : start}
        />
      )}
    </>
  )
}
