import type { BrowserPasskeyRequestChangedEvent } from '#shared/browser/prompts/browser-passkey-request'
import type {
  BrowserPasskeyHandoffOutcome,
  BrowserPasskeyHandoffPlan,
  BrowserPasskeyHandoffSource
} from '#shared/browser/prompts/browser-passkey-handoff'
import type {
  BrowserWebAuthnAccountRequest,
  BrowserWebAuthnAccountResponse
} from '#shared/browser/prompts/browser-webauthn-account'

/** window.api.browser members for WebAuthn account picking and pending passkey requests. */
export type BrowserPasskeyRequestApi = {
  onWebAuthnAccountRequest: (
    callback: (request: BrowserWebAuthnAccountRequest) => void
  ) => () => void
  onWebAuthnAccountRequestClosed: (callback: (event: { requestId: string }) => void) => () => void
  respondWebAuthnAccount: (response: BrowserWebAuthnAccountResponse) => Promise<boolean>
  onPasskeyRequestChanged: (
    callback: (event: BrowserPasskeyRequestChangedEvent) => void
  ) => () => void
  listPasskeyRequests: () => Promise<BrowserPasskeyRequestChangedEvent[]>
  cancelPasskeyRequest: (args: { browserPageId: string; requestId?: number }) => Promise<boolean>
  planPasskeyHandoff: (args: {
    browserPageId: string
    requestId: number
  }) => Promise<BrowserPasskeyHandoffPlan | null>
  findPasskeyHandoffSource: (args: {
    site: string
    browserFamily: string | null
    openedAt: number
  }) => Promise<BrowserPasskeyHandoffSource | null>
  awaitPasskeyHandoffOutcome: (args: {
    browserPageId: string
    site: string
  }) => Promise<BrowserPasskeyHandoffOutcome>
}
