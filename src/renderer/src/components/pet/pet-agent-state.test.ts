import { describe, expect, it } from 'vitest'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import { createPetBaseAnimationSelector, selectPetAnimationName } from './pet-agent-state'

const NOW = 10_000

function done(paneKey: string, overrides: Partial<AgentStatusEntry> = {}): AgentStatusEntry {
  return {
    state: 'done',
    prompt: '',
    updatedAt: NOW,
    stateStartedAt: NOW,
    paneKey,
    stateHistory: [],
    ...overrides
  }
}

function select(entries: AgentStatusEntry[], acknowledgedAgentsByPaneKey: Record<string, number>) {
  return selectPetAnimationName({
    entries,
    acknowledgedAgentsByPaneKey,
    dragging: false,
    dragAnimation: null,
    hovering: false,
    now: NOW,
    staleAfterMs: 1_000
  })
}

describe('selectPetAnimationName acknowledgement', () => {
  it('plays review only for finished turns the user has not acknowledged', () => {
    expect(select([done('a')], {})).toBe('review')
    expect(select([done('a')], { a: NOW - 1 })).toBe('review')
    expect(select([done('a')], { b: NOW })).toBe('review')
    expect(select([done('a')], { a: NOW })).toBe('idle')
    expect(select([done('a'), done('b')], { a: NOW })).toBe('review')
  })

  it('reads a session boundary as the acknowledged turn it restates', () => {
    const boundary = done('a', {
      sessionBoundary: true,
      stateHistory: [{ state: 'done', prompt: '', startedAt: NOW - 500 }]
    })
    expect(select([boundary], { a: NOW - 500 })).toBe('idle')
    expect(select([boundary], {})).toBe('review')
  })
})

describe('createPetBaseAnimationSelector', () => {
  it('prioritizes unread faults over work until viewed, even with live children', () => {
    const selector = createPetBaseAnimationSelector(() => NOW, 1_000)
    const lead = done('lead', {
      state: 'working',
      mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: NOW }
    })
    const statuses = new Map([
      ['lead', lead],
      ['other', done('other')]
    ])
    const state = {
      agentStatusByPaneKey: statuses,
      agentStatusEpoch: 1,
      acknowledgedAgentsByPaneKey: {}
    }
    expect(selector(state)).toBe('failed')
    expect(selector({ ...state, acknowledgedAgentsByPaneKey: { lead: NOW } })).toBe('running')
    expect(selector(state)).toBe('failed')
    expect(select([lead, done('wait', { state: 'blocked' })], {})).toBe('waiting')
    expect(
      select(
        [done('a', { mainAgent: { state: 'done', outcome: 'interruption', stateStartedAt: NOW } })],
        {}
      )
    ).toBe('failed')
    expect(select([done('a', { interrupted: true })], {})).toBe('review')
  })

  it('recomputes review -> idle when a done pane is acknowledged', () => {
    const selector = createPetBaseAnimationSelector(() => NOW, 1_000)
    const statuses = new Map<string, AgentStatusEntry>([['d1', done('d1')]])

    expect(
      selector({
        agentStatusByPaneKey: statuses,
        acknowledgedAgentsByPaneKey: {},
        agentStatusEpoch: 1
      })
    ).toBe('review')

    expect(
      selector({
        agentStatusByPaneKey: statuses,
        acknowledgedAgentsByPaneKey: { d1: NOW },
        agentStatusEpoch: 1
      })
    ).toBe('idle')
  })
})
