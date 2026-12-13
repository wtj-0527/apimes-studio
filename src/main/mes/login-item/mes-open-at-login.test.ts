import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, setLoginItemSettings: vi.fn() } }))

import {
  applyMesOpenAtLogin,
  mesAutostartEntry,
  mesOpenAtLoginOn,
  type OpenAtLoginDeps
} from './mes-open-at-login'

function deps(overrides: Partial<OpenAtLoginDeps> = {}) {
  const files = new Map<string, string>()
  const logins: boolean[] = []
  const value: OpenAtLoginDeps = {
    platform: 'darwin',
    packaged: true,
    setLoginItem: (on) => logins.push(on),
    executable: '/opt/APIMes Studio/apimes-studio',
    autostartDir: '/home/u/.config/autostart',
    writeFile: async (path, text) => {
      files.set(path, text)
    },
    removeFile: async (path) => {
      files.delete(path)
    },
    ...overrides
  }
  return { value, files, logins }
}

describe('open at login', () => {
  it('is off unless turned on', () => {
    expect(mesOpenAtLoginOn({})).toBe(false)
    expect(mesOpenAtLoginOn({ mesOpenAtLogin: false })).toBe(false)
    expect(mesOpenAtLoginOn({ mesOpenAtLogin: true })).toBe(true)
  })

  it('sets the login item on macOS and Windows', async () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const { value, logins } = deps({ platform })
      await applyMesOpenAtLogin(true, value)
      await applyMesOpenAtLogin(false, value)
      expect(logins).toEqual([true, false])
    }
  })

  it('writes and removes an autostart entry on Linux', async () => {
    const { value, files, logins } = deps({ platform: 'linux' })
    await applyMesOpenAtLogin(true, value)
    expect(files.get('/home/u/.config/autostart/apimes-studio.desktop')).toContain(
      'Exec="/opt/APIMes Studio/apimes-studio"'
    )
    await applyMesOpenAtLogin(false, value)
    expect(files.size).toBe(0)
    expect(logins).toEqual([])
  })

  it('never registers a dev build', async () => {
    const { value, files, logins } = deps({ packaged: false, platform: 'linux' })
    await applyMesOpenAtLogin(true, value)
    expect(files.size).toBe(0)
    expect(logins).toEqual([])
  })

  it('escapes the Exec path', () => {
    expect(mesAutostartEntry('/a/"b"$c')).toContain('Exec="/a/\\"b\\"\\$c"')
  })
})
