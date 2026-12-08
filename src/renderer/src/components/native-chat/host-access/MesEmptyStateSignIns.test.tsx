// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../../shared/branding/mes-fork-mode'

const signIns = vi.hoisted(() => ({ own: vi.fn(), apimes: vi.fn() }))
vi.mock('./mes-launch-agent-sign-in', () => ({
  useMesLaunchAgentSignIn: (agent: string) => ({
    signingIn: false,
    signIn: signIns.own,
    label: `Sign in to ${agent}`
  })
}))
vi.mock('./mes-apimes-chat-sign-in', () => ({
  useMesApimesChatSignIn: (agent: string) =>
    agent === 'unrouted'
      ? null
      : { signingIn: false, signIn: signIns.apimes, label: 'Sign in to APIMes' }
}))

import { MesEmptyStateSignIns } from './MesEmptyStateSignIns'

let connected = false
beforeEach(() => {
  setMesUpstreamTestMode(false)
  connected = false
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { mesApimes: { getStatus: () => Promise.resolve({ connected }) } }
  })
})
afterEach(() => {
  cleanup()
  setMesUpstreamTestMode(true)
})

it('signed out of APIMes, a new chat offers the agent’s sign-in and APIMes', async () => {
  render(<MesEmptyStateSignIns agent="grok" />)
  const own = await screen.findByRole('button', { name: 'Sign in to grok' })
  screen.getByRole('button', { name: 'Sign in to APIMes' }).click()
  own.click()
  expect(signIns.apimes).toHaveBeenCalledTimes(1)
  expect(signIns.own).toHaveBeenCalledTimes(1)
})

it('signed in to APIMes, nothing shows', async () => {
  connected = true
  const { container } = render(<MesEmptyStateSignIns agent="grok" />)
  await waitFor(() => expect(container.innerHTML).toBe(''))
})

it('agents APIMes does not route and upstream show nothing', async () => {
  const { container } = render(<MesEmptyStateSignIns agent="unrouted" />)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(container.innerHTML).toBe('')
  cleanup()
  setMesUpstreamTestMode(true)
  const upstream = render(<MesEmptyStateSignIns agent="grok" />)
  expect(upstream.container.innerHTML).toBe('')
})
