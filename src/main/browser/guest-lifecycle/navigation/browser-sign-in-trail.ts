import type { WebContents } from 'electron'
import { cookieImportSite } from '../../../../shared/browser/cookies/cookie-import-sites'
import {
  isSignInStepUrl,
  matchSignInPageUrl
} from '../../cookies/sign-in-import/browser-sign-in-page'

type PageKind = 'sign-in' | 'step' | 'other'

type SignInTrail = {
  /** Where this sign-in started. */
  signInUrl: string
  /** The page the person was after when the site asked them to sign in, if known. */
  returnUrl: string | null
}

type VisitedPage = {
  url: string
  kind: PageKind
  trail: SignInTrail | null
}

type PendingLoad = {
  startUrl: string
  /** A page started it, so it may be a form post that can't be asked for again. */
  startedByPage: boolean
  redirected: boolean
}

export type BrowserStandaloneAddress = {
  /** Shows something useful in a browser that knows nothing of this page's sign-in. */
  openUrl: string
  /** Where to go once signed in. */
  returnUrl: string
}

// One-time values: an address carrying them works only in the browser that started the sign-in.
const ONE_TIME_QUERY_KEY =
  /^(?:state|nonce|ticket|execution|flow|login_challenge|samlrequest|samlresponse|session(?:_?(?:id|key|data))?|.*token)$/i
const SIGN_OUT_SEGMENT = /\/(?:log-?_?out|sign-?_?out)(?:[/.]|$)/i

const visitedByGuest = new WeakMap<WebContents, VisitedPage>()

function parseWebUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

function pageKind(url: URL): PageKind {
  if (isSignInStepUrl(url)) {
    return 'step'
  }
  return matchSignInPageUrl(url.href) ? 'sign-in' : 'other'
}

function isSameSite(a: string, b: string): boolean {
  const left = parseWebUrl(a)
  const right = parseWebUrl(b)
  return Boolean(
    left && right && cookieImportSite(left.hostname) === cookieImportSite(right.hostname)
  )
}

function isSamePath(a: string, b: string): boolean {
  const left = parseWebUrl(a)
  const right = parseWebUrl(b)
  return Boolean(left && right && left.origin === right.origin && left.pathname === right.pathname)
}

const hasOneTimeQuery = (url: URL): boolean =>
  [...url.searchParams.keys()].some((key) => ONE_TIME_QUERY_KEY.test(key))

function returnableUrl(rawUrl: string): string | null {
  const url = parseWebUrl(rawUrl)
  return url && pageKind(url) === 'other' && !SIGN_OUT_SEGMENT.test(url.pathname) ? url.href : null
}

function visit(previous: VisitedPage | null, load: PendingLoad | null, url: URL): VisitedPage {
  const page = { url: url.href, kind: pageKind(url) }
  const sameSite = previous !== null && isSameSite(previous.url, url.href)
  // The site sent the person from the address they opened to its sign-in page.
  const asked =
    page.kind === 'sign-in' && load?.redirected && !load.startedByPage
      ? returnableUrl(load.startUrl)
      : null
  // One page past the sign-in form may be an unnamed step; any further and the sign-in is over.
  if (
    sameSite &&
    previous.trail &&
    !asked &&
    (previous.kind !== 'other' || page.kind === 'step' || isSamePath(previous.url, url.href))
  ) {
    return { ...page, trail: previous.trail }
  }
  if (page.kind !== 'sign-in') {
    return { ...page, trail: null }
  }
  // Another site's page counts only when it sent the person here itself, as "Sign in with" does.
  const sentHere =
    previous !== null &&
    (sameSite || (load?.redirected === true && isSameSite(previous.url, load.startUrl)))
  return {
    ...page,
    trail: {
      signInUrl: url.href,
      returnUrl: asked ?? (sentHere ? returnableUrl(previous.url) : null)
    }
  }
}

/** Remembers, in memory only, where the sign-in a guest is part-way through began. */
export function trackBrowserSignInTrail(guest: WebContents): () => void {
  let pending: PendingLoad | null = null
  const started = (
    details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>
  ): void => {
    if (details.isMainFrame && !details.isSameDocument) {
      pending = {
        startUrl: details.url,
        startedByPage: Boolean(details.initiator),
        redirected: false
      }
    }
  }
  const redirected = (
    details: Electron.Event<Electron.WebContentsDidRedirectNavigationEventParams>
  ): void => {
    if (details.isMainFrame && pending) {
      pending.redirected = true
    }
  }
  const record = (rawUrl: string, load: PendingLoad | null): void => {
    const url = parseWebUrl(rawUrl)
    if (url) {
      visitedByGuest.set(guest, visit(visitedByGuest.get(guest) ?? null, load, url))
    } else {
      visitedByGuest.delete(guest)
    }
  }
  const committed = (_event: Electron.Event, url: string): void => {
    record(url, pending)
    pending = null
  }
  const inPage = (_event: Electron.Event, url: string, isMainFrame: boolean): void => {
    const current = visitedByGuest.get(guest)
    if (isMainFrame && !(current && isSamePath(current.url, url))) {
      record(url, null)
    }
  }
  guest.on('did-start-navigation', started)
  guest.on('did-redirect-navigation', redirected)
  guest.on('did-navigate', committed)
  guest.on('did-navigate-in-page', inPage)
  return () => {
    guest.off('did-start-navigation', started)
    guest.off('did-redirect-navigation', redirected)
    guest.off('did-navigate', committed)
    guest.off('did-navigate-in-page', inPage)
  }
}

/** The sign-in page without the parts that send the person on to this browser's own destination. */
function cleanSignInUrl(rawUrl: string): string | null {
  const url = parseWebUrl(rawUrl)
  if (!url || hasOneTimeQuery(url)) {
    return null
  }
  url.hash = ''
  const destinations = [...url.searchParams].filter(([, value]) => /^(?:\/|https?:)/i.test(value))
  for (const [key] of destinations) {
    url.searchParams.delete(key)
  }
  return url.href
}

/** Where another browser can start the sign-in this guest is in; the page itself when it can. */
export function resolveBrowserStandaloneAddress(
  guest: WebContents
): BrowserStandaloneAddress | null {
  const url = parseWebUrl(guest.getURL())
  if (!url) {
    return null
  }
  const known = visitedByGuest.get(guest)
  const page = known && isSamePath(known.url, url.href) ? known : visit(null, null, url)
  const { trail } = page
  const home = `${url.origin}/`
  const partWay =
    page.kind === 'step' || (page.kind === 'other' ? trail !== null : hasOneTimeQuery(url))
  if (!partWay) {
    return {
      openUrl: url.href,
      returnUrl: page.kind === 'other' ? url.href : (trail?.returnUrl ?? home)
    }
  }
  const startedFrom = trail?.returnUrl ? parseWebUrl(trail.returnUrl) : null
  return {
    openUrl:
      (trail && cleanSignInUrl(trail.signInUrl)) ??
      (startedFrom && !hasOneTimeQuery(startedFrom) ? startedFrom.href : home),
    returnUrl: trail?.returnUrl ?? home
  }
}
