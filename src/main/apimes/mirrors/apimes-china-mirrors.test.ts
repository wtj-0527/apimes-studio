import { describe, expect, it } from 'vitest'
import {
  APIMES_NPMRC_BLOCK,
  APIMES_PIP_CONF,
  APIMES_UV_TOML,
  applyApimesChinaMirrors,
  apimesChinaMirrorsOn,
  mirrorPaths,
  type MirrorFs
} from './apimes-china-mirrors'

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
    await expect(applyApimesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([
      'npm',
      'pip',
      'uv'
    ])
    expect(fs.files[`${HOME}/.npmrc`]).toBe(APIMES_NPMRC_BLOCK)
    expect(fs.files[`${HOME}/.config/pip/pip.conf`]).toBe(APIMES_PIP_CONF)
    expect(fs.files[`${HOME}/.config/uv/uv.toml`]).toBe(APIMES_UV_TOML)
    // Idempotent: a second start changes nothing.
    await expect(applyApimesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([])
    await expect(applyApimesChinaMirrors(false, { ...linux, fs })).resolves.toEqual([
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
    await expect(applyApimesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([])
    await expect(applyApimesChinaMirrors(false, { ...linux, fs })).resolves.toEqual([])
    expect(fs.files[`${HOME}/.npmrc`]).toBe('registry=https://npm.corp.example/\n')
    expect(fs.files[`${HOME}/.config/uv/uv.toml`]).toBe('native-tls = true\n')
  })

  it('appends to an npmrc without a registry and takes only its own lines back out', async () => {
    const fs = memoryFs({ [`${HOME}/.npmrc`]: 'fund=false' })
    await applyApimesChinaMirrors(true, { ...linux, fs })
    expect(fs.files[`${HOME}/.npmrc`]).toBe(`fund=false\n${APIMES_NPMRC_BLOCK}`)
    await applyApimesChinaMirrors(false, { ...linux, fs })
    expect(fs.files[`${HOME}/.npmrc`]).toBe('fund=false\n')
  })

  it('environment overrides win', async () => {
    const fs = memoryFs()
    const env = {
      npm_config_registry: 'https://x/',
      PIP_INDEX_URL: 'https://y/',
      UV_DEFAULT_INDEX: 'https://z/'
    }
    await expect(applyApimesChinaMirrors(true, { ...linux, env, fs })).resolves.toEqual([])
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
    await expect(applyApimesChinaMirrors(true, { ...linux, fs })).resolves.toEqual([])
  })

  it('is on unless turned off', () => {
    expect(apimesChinaMirrorsOn({})).toBe(true)
    expect(apimesChinaMirrorsOn({ apimesChinaMirrors: false })).toBe(false)
  })
})
