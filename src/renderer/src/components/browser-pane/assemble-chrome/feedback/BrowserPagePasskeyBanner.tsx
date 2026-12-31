import { useEffect, useMemo, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { CollapsePresence } from '@/components/ui/collapse'
import { useTranslate } from '@/i18n/use-translate'
import { useBrowserAgentDrivesAnyPage } from '@/lib/browser/agent-activity/browser-agent-activity-state'
import { browserCookieImportFailureText } from '@/lib/browser/cookies/browser-cookie-import-error-copy'
import { browserCookieImportSummaryNotes } from '@/lib/browser/cookies/browser-cookie-import-toast'
import { appStoreActions } from '@/store/actions'
import { errorMessage } from '#shared/errors/error-message'
import type { BrowserPasskeyRequestNotice } from '#shared/browser/prompts/browser-passkey-request'
import { resolveBrowserPasskeyExternalUrl } from '#shared/browser/prompts/browser-passkey-request'
import { useBrowserPageCookieImport } from '../profile-routing/use-browser-page-cookie-import'
import { announceBrowserSignInImport } from './announce-browser-sign-in-import'
import type { BrowserSignInImportDone } from './announce-browser-sign-in-import'
import { BrowserPasskeyHandoffBanner } from './BrowserPasskeyHandoffBanner'
import { BrowserPasskeyRequestBanner } from './BrowserPasskeyRequestBanner'
import {
  setBrowserPasskeyHandoff,
  startBrowserPasskeyHandoff,
  useBrowserPasskeyHandoff,
  type BrowserPasskeyHandoff,
  type BrowserPasskeyHandoffPhase
} from './browser-passkey-handoff-state'
import {
  clearBrowserPasskeyRequest,
  useBrowserPasskeyRequest
} from './browser-passkey-request-state'
import { runBrowserSignInImport } from './browser-sign-in-import-offer-state'

// Covers the moment between a load settling and the page's address reaching this pane.
const MOVED_ON_DELAY_MS = 2_000

type PasskeyBannerProps = {
  browserPageId: string
  pageUrl: string
  worktreeId: string
  /** The page's browser profile; null is the default profile. */
  profileId: string | null
  /** Set on a paired server's page this desktop hosts. */
  clientHostEnvironmentId?: string | null
  resolveOpenExternal: (url: string) => (() => void) | null
  navigateToUrl: (url: string) => void
  /** Shows the result on the page; without it a toast does. */
  onImported?: (done: BrowserSignInImportDone) => void
}

function pageAddress(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    return url.origin + url.pathname
  } catch {
    return rawUrl
  }
}

export function BrowserPagePasskeyBanner(props: PasskeyBannerProps): React.JSX.Element {
  const { browserPageId, pageUrl, resolveOpenExternal } = props
  const passkeyRequest = useBrowserPasskeyRequest(browserPageId)
  const handoff = useBrowserPasskeyHandoff(browserPageId)
  const [dismissedRequestId, setDismissedRequestId] = useState<number | null>(null)
  const [cancellingRequestId, setCancellingRequestId] = useState<number | null>(null)
  const [openingRequestId, setOpeningRequestId] = useState<number | null>(null)

  const cancelPasskey = (request: BrowserPasskeyRequestNotice): void => {
    const activeRequestId = request.requestId
    setCancellingRequestId(activeRequestId)
    void window.api.browser
      .cancelPasskeyRequest({ browserPageId, requestId: activeRequestId })
      .then((cancelled) => {
        if (!cancelled) {
          clearBrowserPasskeyRequest(browserPageId, activeRequestId)
        }
      })
      .catch(() => {})
      .finally(() => {
        setCancellingRequestId((current) => (current === activeRequestId ? null : current))
      })
  }

  if (handoff) {
    return (
      <PasskeyHandoff
        {...props}
        handoff={handoff}
        passkeyPending={passkeyRequest !== null}
        onCancelPasskey={() => {
          setBrowserPasskeyHandoff(browserPageId, null)
          if (passkeyRequest) {
            cancelPasskey(passkeyRequest)
          }
        }}
        onDismiss={() => {
          setBrowserPasskeyHandoff(browserPageId, null)
          setDismissedRequestId(passkeyRequest?.requestId ?? null)
        }}
      />
    )
  }
  const canOpen = (origin: string): boolean =>
    (resolveOpenExternal(resolveBrowserPasskeyExternalUrl(pageUrl, origin)) ??
      resolveOpenExternal(pageUrl)) !== null
  const openExternal = async ({
    requestId,
    origin
  }: BrowserPasskeyRequestNotice): Promise<void> => {
    setOpeningRequestId(requestId)
    const plan = await window.api.browser
      .planPasskeyHandoff({ browserPageId, requestId })
      .catch(() => null)
    setOpeningRequestId((current) => (current === requestId ? null : current))
    if (!plan) {
      // The request ended meanwhile; its site's front page still works in any browser.
      resolveOpenExternal(origin)?.()
      return
    }
    const open = resolveOpenExternal(plan.openUrl)
    if (!open) {
      resolveOpenExternal(origin)?.()
      return
    }
    if (plan.signInImport) {
      startBrowserPasskeyHandoff(browserPageId, {
        pageUrl,
        returnUrl: plan.returnUrl,
        signInImport: plan.signInImport
      })
    }
    open()
  }

  return (
    <CollapsePresence
      value={dismissedRequestId === passkeyRequest?.requestId ? null : passkeyRequest}
    >
      {(request) => (
        <BrowserPasskeyRequestBanner
          origin={request.origin}
          cancelling={cancellingRequestId === request.requestId}
          opening={openingRequestId === request.requestId}
          onCancelPasskey={() => cancelPasskey(request)}
          onOpenExternal={canOpen(request.origin) ? () => void openExternal(request) : null}
          onDismiss={() => setDismissedRequestId(request.requestId)}
        />
      )}
    </CollapsePresence>
  )
}

function PasskeyHandoff({
  browserPageId,
  pageUrl,
  worktreeId,
  profileId,
  clientHostEnvironmentId = null,
  navigateToUrl,
  onImported,
  handoff,
  passkeyPending,
  onCancelPasskey,
  onDismiss
}: PasskeyBannerProps & {
  handoff: BrowserPasskeyHandoff
  passkeyPending: boolean
  onCancelPasskey: () => void
  onDismiss: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const pageIds = useMemo(() => [browserPageId], [browserPageId])
  const agentDriving = useBrowserAgentDrivesAnyPage(pageIds)
  const { pageRoute } = useBrowserPageCookieImport(
    worktreeId,
    clientHostEnvironmentId ? { environmentId: clientHostEnvironmentId, browserPageId } : null
  )
  const { signInImport, phase } = handoff
  const importing = phase.kind === 'importing'
  const movedOn = !importing && pageAddress(handoff.pageUrl) !== pageAddress(pageUrl)

  useEffect(() => {
    if (!movedOn) {
      return
    }
    const timer = setTimeout(() => setBrowserPasskeyHandoff(browserPageId, null), MOVED_ON_DELAY_MS)
    return () => clearTimeout(timer)
  }, [browserPageId, movedOn])

  const runImport = async (evenIfOlder: boolean): Promise<void> => {
    const { site, browserFamily } = signInImport
    const show = (next: BrowserPasskeyHandoffPhase): void =>
      setBrowserPasskeyHandoff(browserPageId, { ...handoff, phase: next })
    show({ kind: 'importing' })
    const found = await window.api.browser
      .findPasskeyHandoffSource({ site, browserFamily, openedAt: handoff.openedAt })
      .catch(() => null)
    if (!found) {
      show({ kind: 'no-login' })
      return
    }
    if (found.fresh === false && !evenIfOlder) {
      show({ kind: 'no-new-login' })
      return
    }
    const { source } = found
    const result = await runBrowserSignInImport(
      () =>
        appStoreActions.importCookiesFromBrowser(
          profileId ?? 'default',
          source.browserFamily,
          source.profileDirectory,
          pageRoute,
          [site]
        ),
      pageRoute?.kind !== 'ssh'
    ).catch((error: unknown) => ({ ok: false as const, reason: errorMessage(error) }))
    if (!result.ok) {
      show({ kind: 'failed', reason: browserCookieImportFailureText(result) })
      return
    }
    if (result.summary.importedCookies === 0) {
      const { warningNote } = browserCookieImportSummaryNotes(result.summary, result)
      show(warningNote ? { kind: 'failed', reason: warningNote } : { kind: 'no-login' })
      return
    }
    const outcome = window.api.browser
      .awaitPasskeyHandoffOutcome({ browserPageId, site })
      .catch(() => ({ asksSignInAt: null }))
    navigateToUrl(handoff.returnUrl)
    const { asksSignInAt } = await outcome
    if (asksSignInAt) {
      setBrowserPasskeyHandoff(browserPageId, {
        ...handoff,
        pageUrl: asksSignInAt,
        phase: { kind: 'refused' }
      })
      return
    }
    setBrowserPasskeyHandoff(browserPageId, null)
    announceBrowserSignInImport(
      { site, browserLabel: source.browserLabel, summary: result.summary },
      result,
      mountedRef.current ? onImported : undefined,
      t
    )
  }

  if (movedOn || (agentDriving && !importing)) {
    return null
  }
  return (
    <BrowserPasskeyHandoffBanner
      signInImport={signInImport}
      phase={phase}
      passkeyPending={passkeyPending}
      onImport={(evenIfOlder) => void runImport(evenIfOlder)}
      onCancelPasskey={onCancelPasskey}
      onDismiss={onDismiss}
    />
  )
}
