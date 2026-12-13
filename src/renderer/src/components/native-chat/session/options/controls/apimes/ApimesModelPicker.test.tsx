// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ApimesModelPickerSetupContext } from '../../../../host-access/apimes-model-picker-setup'
import type { NativeChatHostSetup } from '../../../../host-access/native-chat-host-setup'
import type { SessionOptionDescriptor } from '../../../../../../../../shared/native-chat/input/native-chat-session-options'
import { ApimesModelPicker } from './ApimesModelPicker'

const openApimes = vi.hoisted(() => vi.fn())
vi.mock('@/components/provider-accounts/open-apimes-sign-in-settings', () => ({
  openApimesSignInSettings: openApimes
}))

let connected = false
beforeEach(() => {
  connected = false
  Object.assign(window, {
    api: { apimes: { getStatus: vi.fn(async () => ({ connected })) } }
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function modelRow(values: string[]): SessionOptionDescriptor {
  return {
    id: 'model',
    label: 'Model',
    category: 'model',
    kind: {
      type: 'select',
      currentValue: values[0],
      choices: values.map((value) => ({ value, label: value }))
    },
    valueSource: 'applied',
    transport: 'agent-session',
    settable: true
  }
}

const effort: SessionOptionDescriptor = {
  id: 'effort',
  label: 'Reasoning effort',
  category: 'thought_level',
  kind: { type: 'select', currentValue: 'high', choices: [{ value: 'high', label: 'High' }] },
  valueSource: 'applied',
  transport: 'agent-session',
  settable: true
}

function renderPicker(values: string[], setup: NativeChatHostSetup | null = null) {
  render(
    <TooltipProvider>
      <ApimesModelPickerSetupContext.Provider value={setup}>
        <ApimesModelPicker
          agent="claude"
          switching={false}
          model={modelRow(values)}
          modelReason={null}
          options={[effort]}
          pendingIds={new Set()}
          onSetOption={vi.fn()}
          onAction={vi.fn()}
        />
      </ApimesModelPickerSetupContext.Provider>
    </TooltipProvider>
  )
}

it('lists the models under one search, with no agent tabs, and the model levels', () => {
  renderPicker(['claude-opus-5-5', 'gpt-6-sol'])
  expect(screen.getByPlaceholderText('Search models…')).toBeTruthy()
  expect(screen.queryByRole('tab')).toBeNull()
  expect(screen.getByText('gpt-6-sol')).toBeTruthy()
  // The slider also renders an invisible copy of each label to size its track.
  expect(screen.getAllByText('High').length).toBeGreaterThan(0)
})

it('offers both sign-ins when there is no model', async () => {
  const signIn = vi.fn()
  renderPicker([], { signIn: null, install: null, agentSignIn: { signingIn: false, signIn } })
  expect(screen.getByText('No models available')).toBeTruthy()
  expect(screen.queryByText('High')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Sign in to Claude' }))
  expect(signIn).toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in to APIMes' }))
  expect(openApimes).toHaveBeenCalled()
})

it('offers no APIMes sign-in once signed in to APIMes', async () => {
  connected = true
  renderPicker([])
  expect(await screen.findByText('No models available')).toBeTruthy()
  await Promise.resolve()
  expect(screen.queryByRole('button', { name: 'Sign in to APIMes' })).toBeNull()
})
