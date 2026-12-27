/** What asking for a code, or giving one back, came to; `email` is already masked by the server. */
export type AccountEmailCodeResult =
  | { status: 'sent'; email: string }
  | { status: 'no-email' | 'too-often' | 'signed-out' | 'failed' }

export type AccountEmailConfirmResult = {
  status: 'verified' | 'wrong-code' | 'too-often' | 'signed-out' | 'failed'
}

export const ACCOUNT_EMAIL_CODE = /^\d{6}$/
