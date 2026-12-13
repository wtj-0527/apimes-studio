// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setApimesUpstreamTestMode } from '../../../../../shared/branding/apimes-fork-mode'
import type { AgentPickerEntry } from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import { AgentPickerCatalogStatus } from '../AgentPickerCatalogStatus'
import { ApimesAgentPickerRail } from './ApimesAgentPickerRail'

beforeEach(() => {
  setApimesUpstreamTestMode(false)
  Object.assign(window, {
    api: { apimes: { getStatus: vi.fn(async () => ({ connected: false })) } }
  })
})
afterEach(() => {
  cleanup()
  setApimesUpstreamTestMode(true)
})

const entry = (
  agent: AgentPickerEntry['agent'],
  label: string,
  installed = true
): AgentPickerEntry => ({
  agent,
  label,
  surfaces: installed ? ['chat'] : [],
  rows: [],
  defaultSurface: 'chat',
  terminal: {},
  structured: {},
  catalog: { origin: 'probe', fetchedAt: 1, models: [] },
  catalogRead: 'settled'
})

function renderRail(onSelect: (agent: AgentPickerEntry['agent']) => void) {
  return render(
    <TooltipProvider>
      <DropdownMenu open>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <ApimesAgentPickerRail
            paneRef={() => {}}
            searchRef={() => {}}
            entries={[entry('claude', 'Claude'), entry('pi', 'Pi', false)]}
            pane="claude"
            onSelect={onSelect}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  )
}

it('shows the agent as one dropdown instead of a rail of icons', async () => {
  const onSelect = vi.fn()
  renderRail(onSelect)
  expect(screen.queryByRole('tablist')).toBeNull()
  const trigger = screen.getByText('Claude').closest('[data-apimes-agent-select]')!
  fireEvent.keyDown(trigger, { key: 'ArrowRight' })
  expect(await screen.findByText('Not installed')).toBeTruthy()
  fireEvent.click(screen.getByText('Pi'))
  expect(onSelect).toHaveBeenCalledWith('pi')
  // Picking only browses the agent: the form's menu stays open on its models.
  expect(screen.getByText('Claude')).toBeTruthy()
})

it('offers the sign-ins for an empty model list, as the composer does', async () => {
  render(
    <AgentPickerCatalogStatus entry={entry('claude', 'Claude')} message="x" retryable={false} />
  )
  expect(screen.getByText('No models available')).toBeTruthy()
  expect(await screen.findByRole('button', { name: 'Sign in to APIMes' })).toBeTruthy()
})
