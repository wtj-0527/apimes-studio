// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ApimesModelPickerSetupContext } from '../../../../host-access/apimes-model-picker-setup'
import type { NativeChatHostSetup } from '../../../../host-access/native-chat-host-setup'
import type { SessionOptionDescriptor } from '../../../../../../../../shared/native-chat/input/native-chat-session-options'
import { ChatFavorites } from '@/components/agent/ModelFavorites'
import { setApimesUpstreamTestMode } from '../../../../../../../../shared/branding/apimes-fork-mode'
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
  setApimesUpstreamTestMode(true)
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

const favorites = {
  pinned: () => false,
  failed: false,
  edit: vi.fn(),
  state: { pins: ['apimes:gpt-6.2-sol'], recent: [], revision: 1 }
}

it('lists each model once, and a search leaves no other row or pin behind', () => {
  setApimesUpstreamTestMode(false)
  const apimes = (value: string, legacy?: true) => ({
    value,
    label: value,
    description: 'APIMes',
    ...(legacy ? { legacy } : {})
  })
  const model = modelRow(['claude-opus-5-6'])
  model.kind = {
    type: 'select',
    currentValue: 'claude-opus-5-6',
    choices: [
      apimes('gpt-6.2-sol'),
      apimes('claude-fable-5', true),
      apimes('claude-fable-5-1', true),
      apimes('claude-fable-5-2'),
      apimes('claude-opus-4-6', true),
      apimes('claude-opus-5-6'),
      { value: 'own/fable', label: 'Fable' }
    ]
  }
  const pick = vi.fn()
  render(
    <TooltipProvider>
      <ChatFavorites.Provider value={favorites}>
        <ApimesModelPicker
          agent="claude"
          switching={false}
          model={model}
          modelReason={null}
          options={[]}
          pendingIds={new Set()}
          onSetOption={pick}
          onAction={vi.fn()}
        />
      </ChatFavorites.Provider>
    </TooltipProvider>
  )
  const listed = () =>
    [...document.querySelectorAll('[cmdk-item]')].map((row) => row.getAttribute('data-value'))
  const pins = () => screen.queryAllByRole('button', { name: 'Pin to Frequent' }).length
  const search = (value: string) =>
    fireEvent.change(screen.getByRole('combobox'), { target: { value } })

  fireEvent.click(screen.getByRole('tab', { name: 'APIMes' }))
  fireEvent.click(screen.getByText('More models (3)'))
  expect(listed()).toEqual([
    'gpt-6.2-sol',
    'claude-fable-5-2',
    'claude-opus-5-6',
    '__legacy__',
    'claude-fable-5',
    'claude-fable-5-1',
    'claude-opus-4-6'
  ])
  expect(pins()).toBe(6)

  const list = screen.getByRole('listbox')
  list.scrollTop = 120
  search('fable')
  // The newest match comes first and is in view, wherever the list was scrolled to.
  expect(list.scrollTop).toBe(0)
  expect(listed()).toEqual(['claude-fable-5-2', 'claude-fable-5', 'claude-fable-5-1'])
  expect(pins()).toBe(3)
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
  expect(pick).toHaveBeenCalledWith(model, 'claude-fable-5')

  search('no-such-model')
  expect(listed()).toEqual([])
  expect(pins()).toBe(0)
  expect(screen.getByText('No models match your search.')).toBeTruthy()

  fireEvent.click(screen.getByRole('tab', { name: 'Claude' }))
  search('fable')
  expect(listed()).toEqual(['own/fable'])
  fireEvent.click(screen.getByRole('tab', { name: 'Frequent' }))
  search('fable')
  expect(listed()).toEqual(['own/fable', 'claude-fable-5-2', 'claude-fable-5', 'claude-fable-5-1'])
})
