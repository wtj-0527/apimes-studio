import { basename } from 'node:path'
import { isIP } from 'node:net'
import { app, webContents, type WebContents } from 'electron'
import { cookieImportSite } from '../../../shared/browser/cookies/cookie-import-sites'
import type {
  BrowserPasskeyHandoffImport,
  BrowserPasskeyHandoffOutcome,
  BrowserPasskeyHandoffPlan,
  BrowserPasskeyHandoffSource
} from '../../../shared/browser/prompts/browser-passkey-handoff'
import { resolveBrowserPasskeyExternalUrl } from '../../../shared/browser/prompts/browser-passkey-request'
import { isTeamBrowserCookieImportBlocked } from '../browser-team-policy'
import { signInImportJarForSession } from '../cookies/sign-in-import/browser-sign-in-import-memory'
import { readSiteCookieSourceNow } from '../cookies/sign-in-import/browser-sign-in-import-sources'
import {
  isSignInStepUrl,
  pageShowsSignInField,
  signInPageMatch
} from '../cookies/sign-in-import/browser-sign-in-page'
import { CHROMIUM_BROWSERS } from '../cookies/sources/browser-cookie-source-profiles'
import { browserManager } from '../guest-lifecycle/manager/browser-manager'
import { resolveBrowserStandaloneAddress } from '../guest-lifecycle/navigation/browser-sign-in-trail'
import { findBrowserPasskeyRequestForPage } from './browser-passkey-requests'

const OUTCOME_TIMEOUT_MS = 20_000
const LATE_FORM_RECHECK_MS = 1_500
// macOS bundle names that differ from the label Orca uses for the same browser.
const MAC_BUNDLE_FAMILIES: Record<string, string> = {
  'Brave Browser': 'brave',
  Firefox: 'firefox',
  Safari: 'safari'
}

async function defaultBrowser(): Promise<
  Pick<BrowserPasskeyHandoffImport, 'browserLabel' | 'browserFamily'>
> {
  const unknown = { browserLabel: null, browserFamily: null }
  // Linux names a .desktop file, so there the import looks through every supported browser.
  if (process.platform !== 'darwin') {
    return unknown
  }
  try {
    const { name, path } = await app.getApplicationInfoForProtocol('https://')
    // The bundle's file name, because macOS translates the display name.
    const bundle = basename(path, '.app')
    const browserFamily =
      MAC_BUNDLE_FAMILIES[bundle] ??
      CHROMIUM_BROWSERS.find((browser) => browser.label === bundle)?.family ??
      null
    const browserLabel = browserFamily ? bundle : name.replace(/\.app$/, '') || bundle
    return browserLabel ? { browserLabel, browserFamily } : unknown
  } catch {
    return unknown
  }
}

/** The site whose login another browser could hold; null for plain http, localhost and addresses. */
function importableSite(origin: string): string | null {
  try {
    const { protocol, hostname } = new URL(origin)
    const site = protocol === 'https:' && !isIP(hostname) ? cookieImportSite(hostname) : null
    return site?.includes('.') && !hostname.endsWith('.localhost') ? site : null
  } catch {
    return null
  }
}

export async function planBrowserPasskeyHandoff(
  renderer: WebContents,
  browserPageId: string,
  requestId: number
): Promise<BrowserPasskeyHandoffPlan | null> {
  const request = findBrowserPasskeyRequestForPage(renderer, browserPageId, requestId)
  const guest = request ? webContents.fromId(request.guestId) : undefined
  const address = guest && !guest.isDestroyed() ? resolveBrowserStandaloneAddress(guest) : null
  if (!request || !guest || !address) {
    return null
  }
  const pageUrl = guest.getURL()
  // An embedded frame's own site asked, so that is the sign-in to finish, not this page's.
  const framed = resolveBrowserPasskeyExternalUrl(pageUrl, request.origin)
  const openUrl = framed === pageUrl ? address.openUrl : framed
  const pageGuestId = browserManager.getGuestWebContentsId(browserPageId)
  const pageGuest = pageGuestId === null ? undefined : webContents.fromId(pageGuestId)
  // A sign-in popup belongs to the tab's page, which is the one waiting for the login.
  const returnUrl =
    pageGuest && !pageGuest.isDestroyed() && pageGuest.id !== guest.id
      ? (resolveBrowserStandaloneAddress(pageGuest)?.returnUrl ?? address.returnUrl)
      : address.returnUrl
  const site = importableSite(request.origin)
  const canImport =
    site !== null &&
    !isTeamBrowserCookieImportBlocked() &&
    signInImportJarForSession(guest.session) !== null
  return {
    openUrl,
    returnUrl,
    signInImport: canImport ? { site, ...(await defaultBrowser()) } : null
  }
}

/** Runs on the person's Import click; reads cookie hosts and times, never values. */
export async function findBrowserPasskeyHandoffSource(
  site: string,
  browserFamily: string | null,
  openedAt: number
): Promise<BrowserPasskeyHandoffSource | null> {
  if (cookieImportSite(site) !== site) {
    return null
  }
  if (browserFamily === 'safari') {
    // Safari's store can't be looked into without its import, which reports what it finds.
    return {
      source: {
        browserFamily,
        browserLabel: 'Safari',
        profileDirectory: 'Default',
        profileName: ''
      },
      fresh: null
    }
  }
  const found = await readSiteCookieSourceNow(site, browserFamily)
  if (!found) {
    return null
  }
  const { newestCookieAt, ...source } = found
  return { source, fresh: newestCookieAt >= openedAt }
}

async function asksSignIn(guest: WebContents, site: string): Promise<boolean> {
  const rawUrl = guest.getURL()
  const match = signInPageMatch(rawUrl)
  if (match?.site === site) {
    if (!match.needsField || (await pageShowsSignInField(guest))) {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, LATE_FORM_RECHECK_MS))
    return !guest.isDestroyed() && (await pageShowsSignInField(guest))
  }
  try {
    const url = new URL(rawUrl)
    return cookieImportSite(url.hostname) === site && isSignInStepUrl(url)
  } catch {
    return false
  }
}

/** Resolves once the page's next load ends, saying whether the site still wants a sign-in. */
export function awaitBrowserPasskeyHandoffOutcome(
  renderer: WebContents,
  browserPageId: string,
  site: string
): Promise<BrowserPasskeyHandoffOutcome> {
  const guestId = browserManager.getGuestWebContentsId(browserPageId)
  const guest = guestId === null ? undefined : webContents.fromId(guestId)
  if (
    !guest ||
    guest.isDestroyed() ||
    browserManager.getRendererContextForGuest(guest.id)?.renderer.id !== renderer.id
  ) {
    return Promise.resolve({ asksSignInAt: null })
  }
  return new Promise((resolve) => {
    let navigated = false
    const finish = (asksSignInAt: string | null): void => {
      clearTimeout(timer)
      guest.off('did-navigate', onNavigated)
      guest.off('did-stop-loading', onStopped)
      guest.off('destroyed', onDestroyed)
      resolve({ asksSignInAt })
    }
    const onNavigated = (): void => {
      navigated = true
    }
    const onStopped = (): void => {
      if (navigated && !guest.isLoadingMainFrame()) {
        void asksSignIn(guest, site).then(
          (asks) => finish(asks ? guest.getURL() : null),
          () => finish(null)
        )
      }
    }
    const onDestroyed = (): void => finish(null)
    const timer = setTimeout(() => finish(null), OUTCOME_TIMEOUT_MS)
    guest.on('did-navigate', onNavigated)
    guest.on('did-stop-loading', onStopped)
    guest.once('destroyed', onDestroyed)
  })
}
