// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../shared/branding/apimes-fork-mode'
import type { NativeChatHostSetup } from './native-chat-host-setup'

const signIns = vi.hoisted(() => ({ own: vi.fn(), launch: vi.fn(), apimes: vi.fn() }))
vi.mock('./apimes-launch-agent-sign-in', () => ({
  useApimesLaunchAgentSignIn: (agent: string) => ({
    signingIn: false,
    signIn: signIns.launch,
    label: `Sign in to ${agent}`
  })
}))
vi.mock('@/components/provider-accounts/open-apimes-sign-in-settings', () => ({
  openApimesSignInSettings: signIns.apimes
}))

import { useApimesSignedOutNotice } from './apimes-signed-out-notice'

let connected = false
beforeEach(() => {
  setApimesUpstreamTestMode(false)
  connected = false
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { apimes: { getStatus: () => Promise.resolve({ connected }) } }
  })
})
afterEach(() => {
  cleanup()
  setApimesUpstreamTestMode(true)
})

const noSetup: NativeChatHostSetup = { signIn: null, install: null }

function notice(agent: string, setup: NativeChatHostSetup | null = noSetup, shown = true) {
  return renderHook(() => useApimesSignedOutNotice({ agent, setup, shown }))
}

it('signed out of APIMes, a new chat offers the agent’s sign-in beside APIMes', async () => {
  const { result } = notice('grok')
  await waitFor(() => expect(result.current).not.toBeNull())
  const view = result.current?.signIn
  expect(result.current?.text).toBe('Sign in to Grok or APIMes to start chatting.')
  expect(view?.button?.label).toBe('Sign in to grok')
  expect(view?.secondaryButton?.label).toBe('Sign in to APIMes')
  view?.button?.onClick()
  view?.secondaryButton?.onClick()
  expect(signIns.launch).toHaveBeenCalledTimes(1)
  expect(signIns.apimes).toHaveBeenCalledTimes(1)
})

it('prefers the chat host’s own login over a workspace terminal', async () => {
  const { result } = notice('claude', {
    ...noSetup,
    agentSignIn: { signingIn: false, signIn: signIns.own, label: 'Sign in to Claude' }
  })
  await waitFor(() => expect(result.current).not.toBeNull())
  result.current?.signIn?.button?.onClick()
  expect(signIns.own).toHaveBeenCalledTimes(1)
  expect(signIns.launch).not.toHaveBeenCalled()
})

it('nothing once signed in to APIMes, or when another notice owns Sign in', async () => {
  connected = true
  const signedIn = notice('grok')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(signedIn.result.current).toBeNull()
  connected = false
  const hidden = notice('grok', noSetup, false)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(hidden.result.current).toBeNull()
})

it('agents APIMes does not route and upstream show nothing', async () => {
  const unrouted = notice('not-an-apimes-agent')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(unrouted.result.current).toBeNull()
  setApimesUpstreamTestMode(true)
  const upstream = notice('grok')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(upstream.result.current).toBeNull()
})
