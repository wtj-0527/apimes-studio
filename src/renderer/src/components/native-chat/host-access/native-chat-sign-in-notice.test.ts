import { describe, expect, it, vi } from 'vitest'
import { nativeChatSignInNoticeView } from './native-chat-sign-in-notice'
import type { NativeChatHostSetup } from './native-chat-host-setup'

describe('nativeChatSignInNoticeView (Mes)', () => {
  it("offers the agent's own Sign in and Sign in to APIMes side by side", () => {
    const own = vi.fn()
    const apimes = vi.fn()
    const setup: NativeChatHostSetup = {
      signIn: { signingIn: false, signIn: own, label: 'Sign in to Claude Code' },
      secondarySignIn: {
        signingIn: false,
        signIn: apimes,
        label: 'Sign in to APIMes',
        description: 'Opens Settings → AI provider accounts → APIMes'
      },
      install: null
    }
    const view = nativeChatSignInNoticeView({ kind: 'notSignedIn', agent: 'claude', setup })
    expect(view?.button?.label).toBe('Sign in to Claude Code')
    expect(view?.secondaryButton?.label).toBe('Sign in to APIMes')
    view?.button?.onClick()
    view?.secondaryButton?.onClick()
    expect(own).toHaveBeenCalledOnce()
    expect(apimes).toHaveBeenCalledOnce()
  })

  it('shows one button when there is no second sign-in', () => {
    const setup: NativeChatHostSetup = {
      signIn: { signingIn: false, signIn: vi.fn(), label: 'Sign in to APIMes' },
      install: null
    }
    const view = nativeChatSignInNoticeView({ kind: 'notSignedIn', agent: 'claude', setup })
    expect(view?.button?.label).toBe('Sign in to APIMes')
    expect(view?.secondaryButton).toBeUndefined()
  })
})
