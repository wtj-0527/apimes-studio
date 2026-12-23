import { translate } from '../i18n/mobile-i18n'

export type MobileFeedbackPost = {
  feedback: string
  submissionType: 'connection_diagnostics' | 'crash'
  appVersion: string
  /** `android` or `ios`; sent as `mobile-<platform>` so the desktop's reports stay apart. */
  platform: string
  osRelease?: string
  arch?: string
}

export type MobileFeedbackPostResult = { ok: true } | { ok: false; error: string }

export async function postMobileFeedback(
  _post: MobileFeedbackPost,
  _fetchImpl?: (url: string, init: RequestInit) => Promise<Response>
): Promise<MobileFeedbackPostResult> {
  return {
    ok: false,
    error: translate('diagnostics.feedbackDisabled', 'Feedback submission is disabled.')
  }
}
