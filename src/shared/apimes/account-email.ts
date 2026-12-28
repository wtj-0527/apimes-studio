/** What asking for a code, or giving one back, came to; `email` is already masked by the server. */
export type AccountEmailCodeResult =
  | { status: 'sent'; email: string }
  | { status: 'no-email' | 'too-often' | 'signed-out' | 'failed' }

export type AccountEmailConfirmResult = {
  status: 'verified' | 'wrong-code' | 'too-often' | 'signed-out' | 'failed'
}

/** What proving the email with an invite email's own link came to. */
export type AccountInviteProofResult = {
  status:
    | 'verified'
    | 'wrong-account'
    /** Expired, already used, or not a link the server knows. */
    | 'link-ended'
    /** A server from before invite links could prove an email. */
    | 'unsupported'
    | 'disabled'
    | 'too-often'
    | 'signed-out'
    | 'failed'
}

export const ACCOUNT_INVITE_TOKEN = /^sci_[A-Za-z0-9_-]{43}$/

export const ACCOUNT_EMAIL_CODE = /^\d{6}$/
