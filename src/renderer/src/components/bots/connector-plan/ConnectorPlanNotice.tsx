// APIMes fork layer: why GitHub event wakes and webhook triggers do or don't work on a host, and the
// one step that changes it (sign in, subscribe, renew, check again, retry).
import React from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { refreshBotHost } from '@/lib/bot-catalog'
import { APIMES_STUDIO_PLAN_URL } from '../../../../../shared/apimes/apimes/apimes-agent-routing'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { sharingNeedsPlan, type ConnectorAccess } from '../../../../../shared/bots/connector-access'
import { OrcaSignInButton } from '../../orca-profiles/OrcaSignInProgress'
import { useStudioPlanRecheck } from '../../mobile/use-studio-plan-recheck'
import { connectorPlanBanner, connectorPlanRowLabel } from './connector-plan-copy'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'

/**
 * The host's banner atop its connectors. `quiet`: a state with nothing to do shows nothing (a bot's own
 * Connectors), else its quiet line too (Settings › Bots › Connectors).
 */
export function ConnectorPlanNotice({
  hostId,
  quiet = false,
  className
}: {
  hostId: ExecutionHostId
  quiet?: boolean
  className?: string
}): React.JSX.Element | null {
  const access = useConnectorAccess(hostId)
  return isApimesForkActive() ? (
    <ConnectorPlanNoticeView access={access} hostId={hostId} quiet={quiet} className={className} />
  ) : null
}

/** Why agents on this host can't be shared yet, with the subscription step; nothing once they can. */
export function SharingPlanNotice({
  hostId,
  className
}: {
  hostId: ExecutionHostId
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const access = useConnectorAccess(hostId)
  return isApimesForkActive() && sharingNeedsPlan(access) ? (
    <ConnectorPlanNoticeView
      access={access}
      hostId={hostId}
      text={t(
        'apimes.connectorPlan.sharing',
        'Sharing an agent comes with a Studio subscription. The people you share with don’t need one.'
      )}
      className={className}
    />
  ) : null
}

/** A host's access, and GitHub's row label where it isn't simply usable (APIMes only). */
export function useConnectorPlanRow(hostId: ExecutionHostId): {
  access: ConnectorAccess
  planRow: string | null
} {
  const access = useConnectorAccess(hostId)
  return { access, planRow: isApimesForkActive() ? connectorPlanRowLabel(access) : null }
}

export function ConnectorPlanNoticeView({
  access,
  hostId,
  text,
  quiet = false,
  className
}: {
  access: ConnectorAccess
  /** Said instead of the connectors' own words. */
  text?: string
  hostId: ExecutionHostId
  quiet?: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const banner = connectorPlanBanner(access)
  const local = hostId === LOCAL_EXECUTION_HOST_ID
  const reread = (): void => void refreshBotHost(hostId)
  // Bought in the browser: coming back rechecks, as the relay's plan notice does.
  const recheck = useStudioPlanRecheck(local && banner?.recheck !== undefined, reread)
  if (!banner) {
    return null
  }
  const actionable =
    banner.plan !== undefined || banner.signIn !== undefined || banner.retry !== undefined
  // A bot's own Connectors: its sign-in notices already say so, and a quiet line isn't repeated per bot.
  if (quiet && (banner.signIn !== undefined || (!actionable && banner.tone === 'muted'))) {
    return null
  }
  // A line with nothing to do stays quiet; anything to act on, or to worry about, is a banner.
  if (!actionable && banner.tone === 'muted') {
    return (
      <p
        className={cn('px-1 text-xs text-muted-foreground', className)}
        data-testid="connector-plan-line"
      >
        {banner.text}
      </p>
    )
  }
  return (
    <div
      role="status"
      data-testid="connector-plan-banner"
      data-state={access.state}
      className={cn(
        'flex flex-col gap-2 rounded-md border px-3 py-2.5 text-xs leading-5',
        banner.tone === 'warning'
          ? 'border-status-warning-border bg-status-warning-background text-status-warning-text'
          : 'border-border bg-muted/40 text-muted-foreground',
        className
      )}
    >
      <p>{text ?? banner.text}</p>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {banner.signIn && local ? (
          <OrcaSignInButton size="xs" onConnected={reread}>
            {banner.signIn === 'again'
              ? t('apimes.connectorPlan.signInAgain', 'Sign in again')
              : t('apimes.connectorPlan.signIn', 'Sign in')}
          </OrcaSignInButton>
        ) : null}
        {banner.plan ? (
          <Button
            type="button"
            size="xs"
            variant={banner.plan === 'view' ? 'outline' : 'default'}
            onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}
          >
            {banner.plan === 'subscribe'
              ? t('apimes.connectorPlan.subscribe', 'Subscribe')
              : banner.plan === 'renew'
                ? t('apimes.connectorPlan.renew', 'Renew')
                : t('apimes.connectorPlan.viewPlan', 'View Studio subscription')}
          </Button>
        ) : null}
        {banner.recheck && local ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={recheck.recheck}
            disabled={recheck.checking}
          >
            {recheck.checking ? <Loader2 className="animate-spin" /> : null}
            {banner.recheck === 'renewed'
              ? t('apimes.connectorPlan.recheckRenewed', 'I’ve renewed — check again')
              : t('apimes.relayPlan.recheck', 'I’ve subscribed — check again')}
          </Button>
        ) : null}
        {banner.retry ? (
          <Button type="button" size="xs" variant="outline" onClick={reread}>
            {t('apimes.connectorPlan.retry', 'Retry')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Opened in place of GitHub's setup while the host's account can't use it. */
export function ConnectorPlanDialog({
  hostId,
  open,
  onOpenChange
}: {
  hostId: ExecutionHostId
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>{t('apimes.connectorPlan.dialogTitle', 'Connect GitHub')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('apimes.connectorPlan.dialogTitle', 'Connect GitHub')}
        </DialogDescription>
        <ConnectorPlanNotice hostId={hostId} />
      </DialogContent>
    </Dialog>
  )
}

/** A chat card's buttons for GitHub while the host's Studio subscription keeps it from connecting. */
export function ConnectorPlanCardActions({
  access,
  hostId,
  connect
}: {
  access: ConnectorAccess
  hostId: ExecutionHostId
  /** The card's own Connect button, shown disabled while the service can't be reached. */
  connect: (disabled: boolean) => React.ReactNode
}): React.ReactNode {
  const t = useTranslate()
  const local = hostId === LOCAL_EXECUTION_HOST_ID
  const reread = (): void => void refreshBotHost(hostId)
  const gated = access.state === 'plan-required' || access.state === 'lapsed'
  const recheck = useStudioPlanRecheck(local && gated, reread)
  if (access.state === 'off' || access.state === 'device-not-allowed') {
    return null
  }
  if (access.state === 'unreachable') {
    return (
      <>
        {connect(true)}
        <Button type="button" size="sm" variant="outline" onClick={reread}>
          {t('apimes.connectorPlan.retry', 'Retry')}
        </Button>
      </>
    )
  }
  if (!gated) {
    return connect(false)
  }
  return (
    <>
      <Button type="button" size="sm" onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}>
        {access.state === 'lapsed' && !access.trial
          ? t('apimes.connectorPlan.renew', 'Renew')
          : t('apimes.connectorPlan.subscribe', 'Subscribe')}
      </Button>
      {local ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={recheck.recheck}
          disabled={recheck.checking}
        >
          {recheck.checking ? <Loader2 className="animate-spin" /> : null}
          {access.state === 'lapsed' && !access.trial
            ? t('apimes.connectorPlan.recheckRenewed', 'I’ve renewed — check again')
            : t('apimes.relayPlan.recheck', 'I’ve subscribed — check again')}
        </Button>
      ) : null}
    </>
  )
}
