import { createContext, useContext, useLayoutEffect, useEffect, useState } from 'react'
import { CircleAlert, Loader2 } from 'lucide-react'
import { CopyActionButton } from '@/components/clipboard/CopyActionButton'
import { Button } from '../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { MobileRelayMintFailure } from '../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { cn } from '@/lib/class-names'
import { OrcaSignInButton, OrcaSignInWaitNotice } from '../orca-profiles/OrcaSignInProgress'
import { relayClockSkewMessage } from './relay-clock-skew-message'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import { APIMES_STUDIO_PLAN_URL } from '../../../../shared/apimes/apimes/apimes-agent-routing'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useStudioPlanRecheck } from './use-studio-plan-recheck'
import { relaySignInPrompt } from './relay-sign-in-prompt'

export const RelayPlanRequiredContext = createContext<((required: boolean) => void) | null>(null)

export function MobileRelayMintFailureNotice({
  failure,
  onUseLan,
  onRetry,
  onCopyDiagnostics,
  className,
  compact = false,
  busy = false
}: {
  failure: MobileRelayMintFailure
  onUseLan: () => void
  onRetry: () => void
  onCopyDiagnostics: () => Promise<boolean>
  className?: string
  compact?: boolean
  busy?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const authStatus = useAppStoreKey('orcaProfileAuthStatus')
  const browserWaiting = useAppStoreKey('orcaProfileSignInProgress', (orcaProfileSignInProgress) =>
    Boolean(orcaProfileSignInProgress?.link)
  )
  const providerMissing = failure.stage === 'provider_missing'
  // Why: a signed-out Relay fails every mint; "retry or use LAN" hides the one action that works.
  const signInPrompt = relaySignInPrompt(authStatus?.state, failure.code)
  const reconnectRequired = signInPrompt !== null
  const canSignIn = reconnectRequired && authStatus?.configured !== false
  const notEntitled = failure.code === 'relay_not_entitled'
  // APIMes fork layer: the relay comes with the APIMes Studio subscription.
  const studioPlan = isApimesForkActive() && (notEntitled || failure.code === 'relay_daily_limit')
  const reportRequired = useContext(RelayPlanRequiredContext)
  useLayoutEffect(() => {
    if (studioPlan && notEntitled && reportRequired) {
      reportRequired(true)
      return () => reportRequired(false)
    }
    return undefined
  }, [studioPlan, notEntitled, reportRequired])
  const planRecheck = useStudioPlanRecheck(studioPlan && notEntitled, onRetry)
  const [showBusyFeedback, setShowBusyFeedback] = useState(false)
  useEffect(() => {
    if (!busy) {
      setShowBusyFeedback(false)
      return
    }
    const timer = window.setTimeout(() => setShowBusyFeedback(true), 200)
    return () => window.clearTimeout(timer)
  }, [busy])
  const visibleBusy = busy && showBusyFeedback
  const title = visibleBusy
    ? t('auto.components.mobile.MobileRelayMintFailureNotice.retryingTitle', 'Retrying Orca Relay…')
    : providerMissing
      ? t(
          'auto.components.mobile.MobileRelayMintFailureNotice.unavailableTitle',
          'Orca Relay isn’t available on this desktop.'
        )
      : signInPrompt === 'expired'
        ? t(
            'auto.components.mobile.MobileRelayMintFailureNotice.reconnectTitle',
            'Your Orca account session expired.'
          )
        : signInPrompt === 'sign-in'
          ? t(
              'auto.components.mobile.MobileRelayMintFailureNotice.signInTitle',
              'Orca Relay needs an Orca account.'
            )
          : notEntitled
            ? t(
                'auto.components.mobile.MobileRelayMintFailureNotice.notEntitledTitle',
                'Orca Relay isn’t included with this Orca account.'
              )
            : t(
                'auto.components.mobile.MobileRelayMintFailureNotice.title',
                'Couldn’t create a Relay pairing code.'
              )
  const planTitle =
    failure.code === 'relay_daily_limit'
      ? t('apimes.relayPlan.dailyLimitTitle', 'Today’s relay traffic is used up.')
      : authStatus?.capabilities?.studioPlan?.trial
        ? t('apimes.connectorPlan.trialEnded', 'Your free trial has ended.')
        : t(
            'apimes.relayPlan.requiredTitle',
            'Pairing a phone over the relay needs a Studio subscription.'
          )
  const planBody =
    failure.code === 'relay_daily_limit'
      ? t(
          'apimes.relayPlan.dailyLimitBody',
          'It resets tomorrow. LAN pairing on the same Wi‑Fi still works.'
        )
      : t(
          'apimes.relayPlan.requiredBody',
          'Subscribe to reach this computer from your phone anywhere, or use LAN to pair on the same Wi‑Fi for free.'
        )
  const body = visibleBusy
    ? t(
        'auto.components.mobile.MobileRelayMintFailureNotice.retryingBody',
        'Creating a new pairing code. This can take a moment over a remote connection.'
      )
    : providerMissing
      ? t(
          'auto.components.mobile.MobileRelayMintFailureNotice.unavailableBody',
          'Use LAN to pair over Tailscale or the same Wi‑Fi.'
        )
      : signInPrompt === 'expired'
        ? t(
            'auto.components.mobile.MobileRelayMintFailureNotice.reconnectBody',
            'Sign in again to use Orca Relay, or use LAN to pair over Tailscale or the same Wi‑Fi.'
          )
        : signInPrompt === 'sign-in'
          ? t(
              'auto.components.mobile.MobileRelayMintFailureNotice.signInBody',
              'Sign in under Settings > Orca Account to use Orca Relay, or use LAN to pair over Tailscale or the same Wi‑Fi.'
            )
          : notEntitled
            ? t(
                'auto.components.mobile.MobileRelayMintFailureNotice.unavailableBody',
                'Use LAN to pair over Tailscale or the same Wi‑Fi.'
              )
            : failure.code === 'relay_rate_limited'
              ? t(
                  'auto.components.mobile.MobileRelayMintFailureNotice.rateLimitedBody',
                  'Orca Relay is busy. Wait a minute and retry, or use LAN to pair over Tailscale or the same Wi‑Fi.'
                )
              : failure.code === 'relay_clock_skew' && failure.clockOffsetMs !== undefined
                ? relayClockSkewMessage(failure.clockOffsetMs, t)
                : failure.code === 'relay_tls_untrusted'
                  ? t(
                      'auto.components.mobile.MobileRelayMintFailureNotice.certificateBody',
                      'Orca couldn’t verify the server’s certificate. Try another network or use LAN to pair over Tailscale or the same Wi‑Fi.'
                    )
                  : t(
                      'auto.components.mobile.MobileRelayMintFailureNotice.body',
                      'Retry, or use LAN to pair over Tailscale or the same Wi‑Fi.'
                    )

  return (
    <div
      className={cn(
        'flex w-full min-w-0 items-start gap-2 rounded-lg border p-3 text-xs',
        visibleBusy
          ? 'border-border bg-muted/40 text-foreground'
          : 'border-destructive/30 bg-destructive/10 text-destructive',
        className
      )}
      data-testid="relay-mint-failure-notice"
    >
      {visibleBusy ? (
        <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <p
          className="min-w-0"
          role={visibleBusy ? 'status' : 'alert'}
          aria-live={visibleBusy ? 'polite' : 'assertive'}
        >
          <span className="font-medium">{studioPlan && !visibleBusy ? planTitle : title}</span>{' '}
          {studioPlan && !visibleBusy ? planBody : body}
        </p>
        <div className="flex flex-wrap gap-2">
          {studioPlan && failure.code === 'relay_not_entitled' ? (
            <Button
              type="button"
              size={compact ? 'xs' : 'sm'}
              onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}
              data-testid="relay-studio-plan-subscribe"
            >
              {t('apimes.relayPlan.subscribe', 'Subscribe')}
            </Button>
          ) : null}
          {studioPlan && notEntitled ? (
            <Button
              type="button"
              size={compact ? 'xs' : 'sm'}
              variant="outline"
              onClick={planRecheck.recheck}
              disabled={planRecheck.checking}
              data-testid="relay-studio-plan-recheck"
            >
              {planRecheck.checking ? <Loader2 className="animate-spin" /> : null}
              {t('apimes.relayPlan.recheck', 'I’ve subscribed — check again')}
            </Button>
          ) : null}
          {canSignIn ? (
            <OrcaSignInButton size={compact ? 'xs' : 'sm'} onConnected={onRetry} disabled={busy}>
              {signInPrompt === 'expired'
                ? t(
                    'auto.components.settings.MobilePairingConnectionOptions.signInAgain',
                    'Sign in again'
                  )
                : t(
                    'auto.components.settings.MobilePairingConnectionOptions.signIn',
                    'Sign in for Relay'
                  )}
            </OrcaSignInButton>
          ) : null}
          <Button
            type="button"
            size={compact ? 'xs' : 'sm'}
            variant={canSignIn ? 'outline' : 'default'}
            onClick={onUseLan}
          >
            {t('auto.components.mobile.MobileRelayMintFailureNotice.useLan', 'Use LAN')}
          </Button>
          {!reconnectRequired && !notEntitled && failure.code !== 'relay_daily_limit' ? (
            <Button
              type="button"
              size={compact ? 'xs' : 'sm'}
              variant="outline"
              onClick={onRetry}
              disabled={busy}
              className="w-28"
            >
              {visibleBusy ? <Loader2 className="animate-spin" /> : null}
              {visibleBusy
                ? t('auto.components.mobile.MobileRelayMintFailureNotice.retrying', 'Retrying…')
                : t('auto.components.mobile.MobileRelayMintFailureNotice.retry', 'Retry Relay')}
            </Button>
          ) : null}
          <CopyActionButton
            key={failure.code}
            size={compact ? 'xs' : 'sm'}
            variant="ghost-muted"
            copy={onCopyDiagnostics}
          >
            {t(
              'auto.components.mobile.MobileRelayMintFailureNotice.copyDiagnostics',
              'Copy diagnostics'
            )}
          </CopyActionButton>
        </div>
        {canSignIn && browserWaiting ? <OrcaSignInWaitNotice /> : null}
      </div>
    </div>
  )
}
