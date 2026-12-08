import { describe, expect, it } from 'vitest'
import {
  MES_NPMRC_BLOCK,
  MES_PIP_CONF,
  MES_UV_TOML,
  applyMesChinaMirrors,
  mesChinaMirrorsOn,
  mirrorPaths,
  type MirrorFs
} from './mes-china-mirrors'

function memoryFs(
  files: Record<string, string> = {}
): MirrorFs & { files: Record<string, string> } {
  return {
    files,
    read: async (path) => files[path] ?? null,
    write: async (path, text) => {
      files[path] = text
    },
    remove: async (path) => {
      delete files[path]
    }
  }
}

const HOME = '/home/u'
const linux = { env: {}, platform: 'linux' as const, home: HOME }

describe('domestic mirrors', () => {
  it('fills in npm, pip and uv where nothing is configured, then removes exactly that', async () => {
    const fs = memoryFs()
    await expect(applyMesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([
      'npm',
      'pip',
      'uv'
    ])
    expect(fs.files[`${HOME}/.npmrc`]).toBe(MES_NPMRC_BLOCK)
    expect(fs.files[`${HOME}/.config/pip/pip.conf`]).toBe(MES_PIP_CONF)
    expect(fs.files[`${HOME}/.config/uv/uv.toml`]).toBe(MES_UV_TOML)
    // Idempotent: a second start changes nothing.
    await expect(applyMesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([])
    await expect(applyMesChinaMirrors(false, { ...linux, fs })).resolves.toEqual([
      'npm',
      'pip',
      'uv'
    ])
    expect(fs.files).toEqual({})
  })

  it('keeps the user’s own registry, index and config files', async () => {
    const fs = memoryFs({
      [`${HOME}/.npmrc`]: 'registry=https://npm.corp.example/\n',
      [`${HOME}/.pip/pip.conf`]: '[global]\nindex-url = https://pypi.corp.example/simple\n',
      [`${HOME}/.config/uv/uv.toml`]: 'native-tls = true\n'
    })
    await expect(applyMesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([])
    await expect(applyMesChinaMirrors(false, { ...linux, fs })).resolves.toEqual([])
    expect(fs.files[`${HOME}/.npmrc`]).toBe('registry=https://npm.corp.example/\n')
    expect(fs.files[`${HOME}/.config/uv/uv.toml`]).toBe('native-tls = true\n')
  })

  it('appends to an npmrc without a registry and takes only its own lines back out', async () => {
    const fs = memoryFs({ [`${HOME}/.npmrc`]: 'fund=false' })
    await applyMesChinaMirrors(true, { ...linux, fs })
    expect(fs.files[`${HOME}/.npmrc`]).toBe(`fund=false\n${MES_NPMRC_BLOCK}`)
    await applyMesChinaMirrors(false, { ...linux, fs })
    expect(fs.files[`${HOME}/.npmrc`]).toBe('fund=false\n')
  })

  it('environment overrides win', async () => {
    const fs = memoryFs()
    const env = {
      npm_config_registry: 'https://x/',
      PIP_INDEX_URL: 'https://y/',
      UV_DEFAULT_INDEX: 'https://z/'
    }
    await expect(applyMesChinaMirrors(true, { ...linux, env, fs })).resolves.toEqual([])
  })

  it('follows XDG_CONFIG_HOME and Windows APPDATA', () => {
    expect(mirrorPaths({ XDG_CONFIG_HOME: '/x' }, 'linux', HOME)).toMatchObject({
      npmrc: `${HOME}/.npmrc`,
      pipConf: '/x/pip/pip.conf',
      uvToml: '/x/uv/uv.toml'
    })
    const win = mirrorPaths({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')
    expect(win.pipConf).toContain('pip')
    expect(win.uvToml).toContain('uv')
  })

  it('a failing write is reported, not thrown', async () => {
    const fs = memoryFs()
    fs.write = async () => {
      throw new Error('read-only home')
    }
    await expect(applyMesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([])
  })

  it('is on unless turned off', () => {
    expect(mesChinaMirrorsOn({})).toBe(true)
    expect(mesChinaMirrorsOn({ mesChinaMirrors: false })).toBe(false)
  })
})
