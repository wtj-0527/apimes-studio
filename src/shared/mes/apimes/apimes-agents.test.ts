import { afterEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../branding/mes-fork-mode'
import { apimesChatPickerShowsAgentTabs } from './apimes-agents'

afterEach(() => setMesUpstreamTestMode(true))

describe('apimesChatPickerShowsAgentTabs', () => {
  it('hides the agent tabs in Mes and keeps them upstream', () => {
    setMesUpstreamTestMode(false)
    expect(apimesChatPickerShowsAgentTabs()).toBe(false)
    setMesUpstreamTestMode(true)
    expect(apimesChatPickerShowsAgentTabs()).toBe(true)
  })
})
