// Mes fork layer (see docs/mes/FORK.md): APIMes is the only AI provider in Mes. Signing in writes
// the Token Plan key into Claude Code's and Codex's launch settings (Settings > Agents), so every
// agent Mes starts runs on APIMes; signing out removes it again.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, KeyRound, Loader2, LogOut, RefreshCw, ShieldCheck } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { cn } from '@/lib/class-names'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { ApimesUsagePlans } from './ApimesUsagePlans'
import { isMesForkActive } from '../../../../../../shared/branding/mes-fork-mode'
import {
  APIMES_PURCHASE_URL,
  APIMES_USAGE_POLL_MS,
  type ApimesDeviceCode,
  type ApimesStatus,
  type ApimesUsage
} from '../../../../../../shared/mes/apimes/apimes-agent-routing'
import logo from '../../../../../../../resources/logo.svg'

type Login = { code: ApimesDeviceCode; startedAt: number }

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  // Electron prefixes errors thrown in main with the IPC channel.
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** The device flow: show the code, open the APIMes page, poll until a decision. Null when cancelled. */
async function runDeviceLogin(
  signal: AbortSignal,
  t: ReturnType<typeof useTranslate>,
  onCode: (code: ApimesDeviceCode) => void
): Promise<ApimesStatus | null> {
  const code = await window.api.mesApimes.startDeviceLogin()
  onCode(code)
  openApimesSignInPage(code.verificationUriComplete)
  let interval = code.interval * 1000
  const deadline = Date.now() + code.expiresIn * 1000
  while (Date.now() < deadline) {
    await wait(interval, signal)
    if (signal.aborted) {
      return null
    }
    const poll = await window.api.mesApimes.pollDeviceLogin(code.deviceCode)
    if (poll.state === 'approved') {
      return poll.status
    }
    if (poll.state === 'denied') {
      throw new Error(t('mes.apimes.denied', 'Sign-in was declined on the APIMes page.'))
    }
    if (poll.state === 'expired') {
      break
    }
    if (poll.state === 'slow_down') {
      interval += 5000
    }
  }
  throw new Error(t('mes.apimes.expired', 'The sign-in code expired. Start again.'))
}

/** The APIMes sign-in page opens in the system browser, where the user is signed in to APIMes. */
function openApimesSignInPage(url: string): void {
  void window.api.shell.openUrl(url)
}

export function ApimesAccountsSection(): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [status, setStatus] = useState<ApimesStatus | null>(null)
  const [usage, setUsage] = useState<ApimesUsage | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [login, setLogin] = useState<Login | null>(null)
  const [keyDraft, setKeyDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loginAbort = useRef<AbortController | null>(null)

  const refreshUsage = useCallback((): Promise<void> => {
    setUsageLoading(true)
    return window.api.mesApimes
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
    void window.api.mesApimes.getStatus().then(
      (next) => {
        if (!cancelled) {
          setStatus(next)
        }
      },
      (caught: unknown) => !cancelled && setError(messageOf(caught))
    )
    return () => {
      cancelled = true
      loginAbort.current?.abort()
    }
  }, [])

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
    setLogin(null)
    setKeyDraft('')
    setError(null)
    // The usage poll effect fetches at once for the newly signed-in key.
  }

  const signIn = (): void => {
    loginAbort.current?.abort()
    const abort = new AbortController()
    loginAbort.current = abort
    setError(null)
    setBusy(true)
    void runDeviceLogin(abort.signal, t, (code) => setLogin({ code, startedAt: Date.now() }))
      .then(
        (next) => next && connected(next),
        (caught: unknown) => {
          if (!abort.signal.aborted) {
            setError(messageOf(caught))
            setLogin(null)
          }
        }
      )
      .finally(() => {
        if (loginAbort.current === abort) {
          loginAbort.current = null
          setBusy(false)
        }
      })
  }

  const cancelSignIn = (): void => {
    loginAbort.current?.abort()
    loginAbort.current = null
    setLogin(null)
    setBusy(false)
  }

  const settle = (request: Promise<void>): void => {
    setBusy(true)
    void request
      .catch((caught: unknown) => setError(messageOf(caught)))
      .finally(() => setBusy(false))
  }

  const connectKey = (): void => settle(window.api.mesApimes.connectKey(keyDraft).then(connected))

  const signOut = (): void =>
    settle(
      window.api.mesApimes.disconnect().then((next) => {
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
            {t('mes.apimes.title', 'APIMes')}
          </span>
        }
        description={t('mes.apimes.description', 'Your Token Plan key and usage.')}
        action={
          <button
            type="button"
            onClick={() => openAppHttpLink(APIMES_PURCHASE_URL)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {t('mes.apimes.buy', 'Buy or renew Token Plan')}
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
              <p className="text-xs text-muted-foreground">{t('mes.apimes.loading', 'Loading…')}</p>
            ) : status.connected ? (
              <>
                <p className="text-xs font-medium">
                  {t('mes.apimes.signedIn', 'Signed in')}
                  {status.keyHint ? (
                    <span className="ml-2 font-mono text-muted-foreground">{status.keyHint}</span>
                  ) : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {status.codexRouted
                    ? t(
                        'mes.apimes.routed',
                        'Claude Code and Codex started here use this key. See Settings > Agents for the exact variables.'
                      )
                    : t(
                        'mes.apimes.claudeOnly',
                        'Claude Code uses this key. Sign in again to route Codex too.'
                      )}
                </p>
              </>
            ) : (
              <>
                <p className="text-xs font-medium">
                  {t('mes.apimes.signedOut', 'Not signed in to APIMes')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'mes.apimes.signInHint',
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
                {t('mes.apimes.refresh', 'Refresh usage')}
              </Button>
              <Button variant="outline" size="xs" disabled={busy} onClick={signOut}>
                <LogOut className="size-3" />
                {t('mes.apimes.signOut', 'Sign out')}
              </Button>
            </div>
          ) : status ? (
            <Button size="xs" className="shrink-0" disabled={busy} onClick={signIn}>
              {busy && login ? <Loader2 className="size-3 animate-spin" /> : null}
              {t('mes.apimes.signIn', 'Sign in with APIMes')}
            </Button>
          ) : null}
        </div>

        {login ? (
          <div className="space-y-2 border-t py-3">
            <p className="text-xs text-muted-foreground">
              {t(
                'mes.apimes.confirmCode',
                'Confirm this code on the APIMes page. Waiting for approval…'
              )}
            </p>
            <div className="flex items-center gap-3">
              <span className="rounded-md border px-3 py-1 font-mono text-lg tracking-widest">
                {login.code.userCode}
              </span>
              <Button
                variant="outline"
                size="xs"
                onClick={() => openApimesSignInPage(login.code.verificationUriComplete)}
              >
                {t('mes.apimes.openPage', 'Open the page again')}
              </Button>
              <Button variant="ghost" size="xs" onClick={cancelSignIn}>
                {t('mes.apimes.cancel', 'Cancel')}
              </Button>
            </div>
          </div>
        ) : null}

        {status && !status.connected && !login ? (
          <div className="flex items-center gap-2 border-t py-3">
            <KeyRound className="size-4 shrink-0 text-muted-foreground" />
            <Input
              type="password"
              value={keyDraft}
              onChange={(event) => setKeyDraft(event.target.value)}
              placeholder={t('mes.apimes.keyPlaceholder', 'Or paste your Token Plan unified key')}
              variant="code"
              aria-label={t('mes.apimes.keyPlaceholder', 'Or paste your Token Plan unified key')}
            />
            <Button
              variant="outline"
              size="xs"
              disabled={busy || keyDraft.trim().length === 0}
              onClick={connectKey}
            >
              {t('mes.apimes.connect', 'Connect')}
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
                {t('mes.apimes.today', 'Today: {{requests}} requests, {{tokens}} tokens', {
                  requests: numbers.format(usage.today.requests),
                  tokens: numbers.format(usage.today.totalTokens)
                })}
              </p>
            ) : null}
            {!usage.valid ? (
              <p className="text-xs text-destructive">
                {t(
                  'mes.apimes.invalid',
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
export function mesProviderSections(
  upstream: readonly (React.ReactElement | null)[]
): (React.ReactElement | null)[] {
  if (!isMesForkActive() || isWebClientLocation()) {
    return [...upstream]
  }
  return [<ApimesAccountsSection key="apimes" />, ...upstream]
}
