// Mes fork layer: in-app feedback and crash reports go to APIMes as support tickets (APIMes
// module tokenplan/studioapp, POST cloud.apimes.com/v1/app/feedback, ticket category "studio") of
// the account whose APIMes Studio device key this app is signed in with; the user follows the
// replies under 「工单」 on apimes.com. Signed out there is no account to file under, so feedback
// is copied and the web ticket page opens instead (the user signs in there and pastes it).
import { clipboard, shell } from 'electron'
import { isMesForkActive } from '../../../shared/branding/mes-fork-mode'
import { APIMES_TICKETS_URL } from '../../../shared/mes/apimes-studio-downloads'
import type { FeedbackSubmitResult } from '../../../shared/feedback/feedback-submit-contract'
import { currentApimesKey } from '../apimes/apimes-cloud-account'
import { mesFeedbackStore } from './mes-feedback-store'
import { MES_FEEDBACK_SIGN_IN_REQUIRED_STATUS } from '../../../shared/mes/mes-feedback-status'

function deviceKey(): string | null {
  const store = mesFeedbackStore()
  if (!store) {
    return null
  }
  try {
    return currentApimesKey(store)
  } catch {
    return null
  }
}

/** The feedback request's Authorization header; none upstream or signed out. */
export function mesFeedbackHeaders(): Record<string, string> {
  if (!isMesForkActive()) {
    return {}
  }
  const key = deviceKey()
  return key ? { Authorization: `Bearer ${key}` } : {}
}

export type MesFeedbackSignedOutDeps = {
  hasKey: () => boolean
  copy: (text: string) => void
  openExternal: (url: string) => Promise<unknown>
}

const defaultDeps: MesFeedbackSignedOutDeps = {
  hasKey: () => deviceKey() !== null,
  copy: (text) => clipboard.writeText(text),
  openExternal: (url) => shell.openExternal(url)
}

/**
 * Null when the submission can go out. Signed out: user feedback is copied and the web ticket page
 * opens; crash reports (sent from the crash dialog) just fail, since their bundle cannot be pasted.
 */
export async function mesFeedbackSignedOut(
  submission: { feedback: string; submissionType?: string },
  deps: MesFeedbackSignedOutDeps = defaultDeps
): Promise<FeedbackSubmitResult | null> {
  if (!isMesForkActive() || deps.hasKey()) {
    return null
  }
  if (submission.submissionType !== 'crash') {
    try {
      deps.copy(submission.feedback)
      await deps.openExternal(APIMES_TICKETS_URL)
    } catch (error) {
      console.warn('[mes] Could not hand feedback to the ticket page:', error)
    }
  }
  return { ok: false, status: MES_FEEDBACK_SIGN_IN_REQUIRED_STATUS, error: 'sign_in_required' }
}
