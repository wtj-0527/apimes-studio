import type { useTranslate } from '@/i18n/use-translate'
import { emitBrowserCookieImportToast } from '@/lib/browser/cookies/browser-cookie-import-toast'
import type { BrowserCookieImportSummary } from '../../../../../../shared/browser/workspaces/browser-workspace-types'
import { shortBrowserLabel } from './BrowserSignInImportBanner'

export type BrowserSignInImportDone = {
  site: string
  browserLabel: string
  summary: BrowserCookieImportSummary
}

/** Says what one site's import brought over: on the page when it can, else (or with a warning) in a toast. */
export function announceBrowserSignInImport(
  done: BrowserSignInImportDone,
  result: Parameters<typeof emitBrowserCookieImportToast>[2],
  onImported: ((done: BrowserSignInImportDone) => void) | undefined,
  t: ReturnType<typeof useTranslate>
): void {
  const { site, browserLabel, summary } = done
  const hasWarning = Boolean(summary.warning) || (summary.partitionSkippedCookies ?? 0) > 0
  if (onImported && !hasWarning) {
    onImported(done)
    return
  }
  emitBrowserCookieImportToast(
    summary,
    t('browser.signInImport.imported', 'Imported {{count}} {{site}} cookies from {{browser}}', {
      count: summary.importedCookies,
      site,
      browser: shortBrowserLabel(browserLabel),
      defaultValue_one: 'Imported {{count}} {{site}} cookie from {{browser}}'
    }),
    result
  )
}
