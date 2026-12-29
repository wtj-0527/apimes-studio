// APIMes fork layer (see docs/apimes/FORK.md): APIMes is the only AI provider in APIMes. Signing in writes
// the Token Plan key into Claude Code's and Codex's launch settings (Settings > Agents), so every
// agent APIMes starts runs on APIMes; signing out removes it again.
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, KeyRound, Loader2, LogOut, RefreshCw, ShieldCheck } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { cn } from '@/lib/class-names'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { ApimesUsagePlans } from './ApimesUsagePlans'
import { isApimesForkActive } from '../../../../../../shared/branding/apimes-fork-mode'
import {
  APIMES_PURCHASE_URL,
  APIMES_USAGE_POLL_MS,
  type ApimesStatus,
  type ApimesUsage
} from '../../../../../../shared/apimes/apimes/apimes-agent-routing'
import { useApimesLogin } from '@/components/provider-accounts/use-apimes-login'
import logo from '../../../../../../../resources/logo.svg'

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  // Electron prefixes errors thrown in main with the IPC channel.
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function ApimesAccountsSection(): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  // Signing the account out takes the key too.
  const authStatus = useAppStoreKey('orcaProfileAuthStatus')
  const [status, setStatus] = useState<ApimesStatus | null>(null)
  const [usage, setUsage] = useState<ApimesUsage | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refreshUsage = useCallback((): Promise<void> => {
    setUsageLoading(true)
    return window.api.apimes
      .getUsage()
      .then(
        (next) => {
          setUsage(next)
          setError(null)
        },
        (caught: unknown) => setError(messageOf(caught))
      )
      .finally(() => setUsageLoading(false))
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.api.apimes.getStatus().then(
      (next) => {
        if (!cancelled) {
          setStatus(next)
          if (!next.connected) {
            setUsage(null)
          }
        }
      },
      (caught: unknown) => !cancelled && setError(messageOf(caught))
    )
    return () => {
      cancelled = true
    }
  }, [authStatus])

  // Same cadence as the status bar: an open settings page must not keep showing hours-old usage.
  // Fetches at once on sign-in or a key change, then every APIMES_USAGE_POLL_MS while visible.
  const signedInKey = status?.connected ? (status.keyHint ?? '') : null
  useEffect(() => {
    if (signedInKey === null) {
      return
    }
    return installWindowVisibilityInterval({
      run: () => void refreshUsage(),
      intervalMs: APIMES_USAGE_POLL_MS,
      slowWhileUnfocused: true
    })
  }, [signedInKey, refreshUsage])

  const connected = (next: ApimesStatus): void => {
    setStatus(next)
    setKeyDraft('')
    setError(null)
    // The usage poll effect fetches at once for the newly signed-in key.
  }

  const login = useApimesLogin(connected, messageOf)

  const settle = (request: Promise<void>): void => {
    setBusy(true)
    void request
      .catch((caught: unknown) => setError(messageOf(caught)))
      .finally(() => setBusy(false))
  }

  const connectKey = (): void => settle(window.api.apimes.connectKey(keyDraft).then(connected))

  const signOut = (): void =>
    settle(
      window.api.apimes.disconnect().then((next) => {
        setStatus(next)
        setUsage(null)
        setError(null)
      })
    )

  const formatReset = (iso: string | null): string => {
    if (!iso) {
      return ''
    }
    const date = new Date(iso)
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString(locale, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
  }
  const numbers = new Intl.NumberFormat(locale)

  return (
    <div id="accounts-apimes" className="scroll-mt-6">
      <SettingsGroup
        title={
          <span className="flex items-center gap-2">
            <img src={logo} alt="" aria-hidden className="size-4 rounded-sm" />
            {t('apimes.apimes.title', 'APIMes')}
          </span>
        }
        description={t('apimes.apimes.description', 'Your Token Plan key and usage.')}
        action={
          <button
            type="button"
            onClick={() => openAppHttpLink(APIMES_PURCHASE_URL)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {t('apimes.apimes.buy', 'Buy or renew Token Plan')}
            <ExternalLink className="size-3" />
          </button>
        }
      >
        <div className="flex items-start gap-3 py-3">
          <ShieldCheck
            className={cn(
              'mt-0.5 size-4 shrink-0',
              status?.connected ? 'text-foreground' : 'text-muted-foreground'
            )}
          />
          <div className="min-w-0 flex-1 space-y-1">
            {status === null ? (
              <p className="text-xs text-muted-foreground">
                {t('apimes.apimes.loading', 'Loading…')}
              </p>
            ) : status.connected ? (
              <>
                <p className="text-xs font-medium">
                  {t('apimes.apimes.signedIn', 'Signed in')}
                  {status.keyHint ? (
                    <span className="ml-2 font-mono text-muted-foreground">{status.keyHint}</span>
                  ) : null}
                </p>
                {status.codexRouted ? null : (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'apimes.apimes.claudeOnly',
                      'Claude Code uses this key. Sign in again to route Codex too.'
                    )}
                  </p>
                )}
              </>
            ) : login.feedback ? (
              login.feedback
            ) : (
              <>
                <p className="text-xs font-medium">
                  {t('apimes.apimes.signedOut', 'Not signed in to APIMes')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'apimes.apimes.signInHint',
                    'Sign in opens the APIMes page in your browser. Confirm the code shown here and you are connected automatically.'
                  )}
                </p>
              </>
            )}
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
          {status?.connected ? (
            <div className="flex shrink-0 gap-2">
              <Button
                variant="outline"
                size="xs"
                disabled={usageLoading}
                onClick={() => void refreshUsage()}
              >
                {usageLoading ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <RefreshCw className="size-3" />
                )}
                {t('apimes.apimes.refresh', 'Refresh usage')}
              </Button>
              <Button variant="outline" size="xs" disabled={busy} onClick={signOut}>
                <LogOut className="size-3" />
                {t('apimes.apimes.signOut', 'Sign out')}
              </Button>
            </div>
          ) : status && !login.feedback ? (
            <Button
              size="xs"
              className="shrink-0"
              disabled={busy}
              onClick={() => {
                setError(null)
                login.start()
              }}
            >
              {t('apimes.apimes.signIn', 'Sign in with APIMes')}
            </Button>
          ) : null}
        </div>

        {status && !status.connected && !login.feedback ? (
          <div className="flex items-center gap-2 border-t py-3">
            <KeyRound className="size-4 shrink-0 text-muted-foreground" />
            <Input
              type="password"
              value={keyDraft}
              onChange={(event) => setKeyDraft(event.target.value)}
              placeholder={t(
                'apimes.apimes.keyPlaceholder',
                'Or paste your Token Plan unified key'
              )}
              variant="code"
              aria-label={t('apimes.apimes.keyPlaceholder', 'Or paste your Token Plan unified key')}
            />
            <Button
              variant="outline"
              size="xs"
              disabled={busy || keyDraft.trim().length === 0}
              onClick={connectKey}
            >
              {t('apimes.apimes.connect', 'Connect')}
            </Button>
          </div>
        ) : null}

        {status?.connected && usage ? (
          <div className="space-y-3 border-t py-3">
            <ApimesUsagePlans
              usage={usage}
              numbers={numbers}
              formatReset={formatReset}
              onSeatsChanged={() => void refreshUsage()}
            />
            {usage.today ? (
              <p className="text-xs text-muted-foreground">
                {t('apimes.apimes.today', 'Today: {{requests}} requests, {{tokens}} tokens', {
                  requests: numbers.format(usage.today.requests),
                  tokens: numbers.format(usage.today.totalTokens)
                })}
              </p>
            ) : null}
            {!usage.valid ? (
              <p className="text-xs text-destructive">
                {t(
                  'apimes.apimes.invalid',
                  'This key is not active. Renew your Token Plan or sign in again.'
                )}
              </p>
            ) : null}
          </div>
        ) : null}
      </SettingsGroup>
    </div>
  )
}

/**
 * The sections Settings > AI provider accounts shows: APIMes first, then upstream's own provider
 * accounts (Claude, Codex, Gemini, ...), which still sign in with each provider's own login. The web
 * client cannot sign the desktop in to APIMes, so it shows only upstream's sections.
 */
export function apimesProviderSections(
  upstream: readonly (React.ReactElement | null)[]
): (React.ReactElement | null)[] {
  if (!isApimesForkActive() || isWebClientLocation()) {
    return [...upstream]
  }
  return [<ApimesAccountsSection key="apimes" />, ...upstream]
}
