import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { BrowserWebAuthnAccountResponse } from '../../../shared/browser/prompts/browser-webauthn-account'
import {
  BROWSER_PASSKEY_REQUEST_CANCEL_PAGE_CHANNEL,
  BROWSER_PASSKEY_REQUEST_LIST_CHANNEL,
  type BrowserPasskeyRequestChangedEvent
} from '../../../shared/browser/prompts/browser-passkey-request'
import {
  BROWSER_PASSKEY_HANDOFF_OUTCOME_CHANNEL,
  BROWSER_PASSKEY_HANDOFF_PLAN_CHANNEL,
  BROWSER_PASSKEY_HANDOFF_SOURCE_CHANNEL,
  type BrowserPasskeyHandoffOutcome,
  type BrowserPasskeyHandoffPlan,
  type BrowserPasskeyHandoffSource
} from '../../../shared/browser/prompts/browser-passkey-handoff'
import type {
  BrowserPagePromptResponse,
  BrowserPagePromptResult
} from '../../../shared/browser/prompts/browser-page-prompt'
import {
  cancelBrowserPasskeyRequestsForPage,
  listBrowserPasskeyRequestsForRenderer
} from '../../browser/webauthn/browser-passkey-requests'
import { respondToBrowserWebAuthnAccountRequest } from '../../browser/webauthn/browser-webauthn-account-picker'
import { isTrustedBrowserRenderer } from './browser-renderer-trust'

// Lazy: most sessions never hand a passkey sign-in to another browser.
const loadPasskeyHandoff = () => import('../../browser/webauthn/browser-passkey-handoff')

export function registerBrowserPromptHandlers(registrar: IpcHandleRegistrar): void {
  registrar.handle(
    'browser:respondWebAuthnAccount',
    (event, response: BrowserWebAuthnAccountResponse): boolean => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return false
      }
      return respondToBrowserWebAuthnAccountRequest(event.sender, response)
    }
  )

  registrar.handle(
    BROWSER_PASSKEY_REQUEST_CANCEL_PAGE_CHANNEL,
    (event, args: { browserPageId?: unknown; requestId?: unknown } | undefined): boolean => {
      if (!isTrustedBrowserRenderer(event.sender) || typeof args?.browserPageId !== 'string') {
        return false
      }
      if (args.requestId !== undefined && typeof args.requestId !== 'number') {
        return false
      }
      return cancelBrowserPasskeyRequestsForPage(event.sender, args.browserPageId, args.requestId)
    }
  )

  registrar.handle(
    BROWSER_PASSKEY_REQUEST_LIST_CHANNEL,
    (event): BrowserPasskeyRequestChangedEvent[] => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return []
      }
      return listBrowserPasskeyRequestsForRenderer(event.sender)
    }
  )

  registrar.handle(
    BROWSER_PASSKEY_HANDOFF_PLAN_CHANNEL,
    async (
      event,
      args: { browserPageId?: unknown; requestId?: unknown } | undefined
    ): Promise<BrowserPasskeyHandoffPlan | null> => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.browserPageId !== 'string' ||
        typeof args.requestId !== 'number'
      ) {
        return null
      }
      const { planBrowserPasskeyHandoff } = await loadPasskeyHandoff()
      return planBrowserPasskeyHandoff(event.sender, args.browserPageId, args.requestId)
    }
  )

  registrar.handle(
    BROWSER_PASSKEY_HANDOFF_SOURCE_CHANNEL,
    async (
      event,
      args: { site?: unknown; browserFamily?: unknown; openedAt?: unknown } | undefined
    ): Promise<BrowserPasskeyHandoffSource | null> => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.site !== 'string' ||
        (args.browserFamily !== null && typeof args.browserFamily !== 'string') ||
        typeof args.openedAt !== 'number'
      ) {
        return null
      }
      const { findBrowserPasskeyHandoffSource } = await loadPasskeyHandoff()
      return findBrowserPasskeyHandoffSource(args.site, args.browserFamily, args.openedAt)
    }
  )

  registrar.handle(
    BROWSER_PASSKEY_HANDOFF_OUTCOME_CHANNEL,
    async (
      event,
      args: { browserPageId?: unknown; site?: unknown } | undefined
    ): Promise<BrowserPasskeyHandoffOutcome> => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.browserPageId !== 'string' ||
        typeof args.site !== 'string'
      ) {
        return { asksSignInAt: null }
      }
      const { awaitBrowserPasskeyHandoffOutcome } = await loadPasskeyHandoff()
      return awaitBrowserPasskeyHandoffOutcome(event.sender, args.browserPageId, args.site)
    }
  )

  registrar.handle(
    'browser:respondPagePrompt',
    async (event, response: BrowserPagePromptResponse): Promise<BrowserPagePromptResult> => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return 'rejected'
      }
      const { respondToBrowserPagePrompt } =
        await import('../../browser/guest-lifecycle/prompts/browser-page-prompts')
      return respondToBrowserPagePrompt(event.sender, response)
    }
  )

  registrar.handle(
    'browser:openStreamedExternalAppLink',
    async (event, rawUrl: unknown): Promise<boolean> => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return false
      }
      const { openStreamedBrowserExternalAppLink } =
        await import('../../browser/guest-lifecycle/prompts/browser-external-app-launch')
      return openStreamedBrowserExternalAppLink(rawUrl)
    }
  )
}
