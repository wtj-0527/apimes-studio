// APIMes fork layer: whether the paired desktop is signed in to APIMes. Signing in routes Claude Code,
// Codex and the other agents through the Token Plan key (apimes-routing-settings), which the
// phone's Accounts screen can't see in the agents' own account lists, so it asks the desktop.
export const APIMES_ACCOUNT_STATUS_METHOD = 'apimesAccount.status'

export type ApimesHostAccountStatus = {
  connected: boolean
  /** The key's masked tail, as the desktop's Accounts settings show it. */
  keyHint: string | null
}

/** The desktop's Token Plan usage, as its status bar shows it; null when it is signed out. */
export const APIMES_ACCOUNT_USAGE_METHOD = 'apimesAccount.usage'
