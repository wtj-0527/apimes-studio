import type { BrowserSignInImportSource } from '../cookies/browser-sign-in-import-offer'

/** Renderer → main: how to finish this page's passkey sign-in in the system browser. */
export const BROWSER_PASSKEY_HANDOFF_PLAN_CHANNEL = 'browser:planPasskeyHandoff'
/** Renderer → main, on the person's click: which profile holds the login they just made. */
export const BROWSER_PASSKEY_HANDOFF_SOURCE_CHANNEL = 'browser:findPasskeyHandoffSource'
/** Renderer → main, before it navigates: whether the next page still asks for a sign-in. */
export const BROWSER_PASSKEY_HANDOFF_OUTCOME_CHANNEL = 'browser:awaitPasskeyHandoffOutcome'

export type BrowserPasskeyHandoffImport = {
  /** Registrable domain; the import covers it and its subdomains. */
  site: string
  /** The default browser's name; null when the system doesn't say. */
  browserLabel: string | null
  /** Null with a label means logins can't be imported from that browser. */
  browserFamily: string | null
}

export type BrowserPasskeyHandoffPlan = {
  openUrl: string
  returnUrl: string
  /** Null where logins can't be imported at all, so only the link opens. */
  signInImport: BrowserPasskeyHandoffImport | null
}

export type BrowserPasskeyHandoffSource = {
  source: BrowserSignInImportSource
  /** The browser wrote cookies for the site after the link opened; null when that isn't known. */
  fresh: boolean | null
}

export type BrowserPasskeyHandoffOutcome = {
  /** The page still asking for a sign-in; null when it doesn't, or nobody can tell. */
  asksSignInAt: string | null
}
