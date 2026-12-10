import { afterEach, describe, expect, it, vi } from 'vitest'

const electronApp = vi.hoisted(() => ({ isPackaged: true }))
vi.mock('electron', () => ({ app: electronApp }))

import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import { mesAppWindowDevToolsAllowed } from './mes-app-devtools'

describe('APIMes Studio window DevTools', () => {
  afterEach(() => {
    setMesUpstreamTestMode(true)
    electronApp.isPackaged = true
  })

  it('are off in packaged APIMes Studio builds', () => {
    setMesUpstreamTestMode(false)
    expect(mesAppWindowDevToolsAllowed()).toBe(false)
  })

  it('stay on in development builds and upstream', () => {
    setMesUpstreamTestMode(false)
    electronApp.isPackaged = false
    expect(mesAppWindowDevToolsAllowed()).toBe(true)
    electronApp.isPackaged = true
    setMesUpstreamTestMode(true)
    expect(mesAppWindowDevToolsAllowed()).toBe(true)
  })
})
