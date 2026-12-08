// Mes fork layer (docs/mes/FORK.md): APIMes Studio's users are mostly in mainland China, where
// npm, PyPI and GitHub downloads crawl or break off. On by default (Settings → General →
// Domestic mirrors), the app points the user-level configs of npm (and pnpm, which reads
// ~/.npmrc), pip and uv at domestic mirrors, so agents and the user's own terminals install from
// them. It writes only where nothing is configured (never another registry or index the user
// chose) and marks what it wrote; turning the setting off removes exactly that. Node.js itself
// (nvm) is covered where the app installs it: mes-npm-install.ts.
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'

export const MES_NPM_MIRROR = 'https://registry.npmmirror.com/'
export const MES_PYPI_MIRROR = 'https://mirrors.aliyun.com/pypi/simple/'
export const MES_PYTHON_INSTALL_MIRROR =
  'https://registry.npmmirror.com/-/binary/python-build-standalone'

const MARK = '# Added by APIMes Studio (Settings → General → Domestic mirrors; off removes it)'

export const MES_NPMRC_BLOCK = `${MARK}\nregistry=${MES_NPM_MIRROR}\n`
export const MES_PIP_CONF = `${MARK}\n[global]\nindex-url = ${MES_PYPI_MIRROR}\n`
export const MES_UV_TOML =
  `${MARK}\npython-install-mirror = "${MES_PYTHON_INSTALL_MIRROR}"\n\n` +
  `[[index]]\nurl = "${MES_PYPI_MIRROR}"\ndefault = true\n`

type Env = Readonly<Record<string, string | undefined>>

export type MirrorPaths = {
  npmrc: string
  pipConf: string
  /** Other pip config files; one with index-url already chose an index. */
  pipOthers: string[]
  uvToml: string
}

/** Where npm, pip and uv read their per-user config (pip/uv honor XDG_CONFIG_HOME, as the app's terminals do). */
export function mirrorPaths(env: Env, platform: NodeJS.Platform, home: string): MirrorPaths {
  const npmrc =
    env.NPM_CONFIG_USERCONFIG?.trim() || env.npm_config_userconfig?.trim() || join(home, '.npmrc')
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim() || join(home, 'AppData', 'Roaming')
    return {
      npmrc,
      pipConf: join(appData, 'pip', 'pip.ini'),
      pipOthers: [join(home, 'pip', 'pip.ini')],
      uvToml: join(appData, 'uv', 'uv.toml')
    }
  }
  const config = env.XDG_CONFIG_HOME?.trim() || join(home, '.config')
  return {
    npmrc,
    pipConf: join(config, 'pip', 'pip.conf'),
    pipOthers: [
      join(home, '.pip', 'pip.conf'),
      join(home, '.config', 'pip', 'pip.conf'),
      ...(platform === 'darwin'
        ? [join(home, 'Library', 'Application Support', 'pip', 'pip.conf')]
        : []),
      '/etc/pip.conf',
      '/etc/xdg/pip/pip.conf'
    ],
    uvToml: join(config, 'uv', 'uv.toml')
  }
}

export type MirrorFs = {
  read: (path: string) => Promise<string | null>
  write: (path: string, text: string) => Promise<void>
  remove: (path: string) => Promise<void>
}

const realFs: MirrorFs = {
  read: (path) => readFile(path, 'utf8').catch(() => null),
  write: async (path, text) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text, 'utf8')
  },
  remove: (path) => rm(path, { force: true })
}

const HAS_REGISTRY = /^\s*registry\s*=/m
const HAS_INDEX_URL = /^\s*index-url\s*=/m

function withoutNpmBlock(text: string): string {
  return text.replace(`\n${MES_NPMRC_BLOCK}`, '\n').replace(MES_NPMRC_BLOCK, '')
}

export type MirrorChange = 'npm' | 'pip' | 'uv'

/** Writes (on) or removes (off) the mirror configs; returns what changed. Never throws. */
export async function applyMesChinaMirrors(
  on: boolean,
  deps: { env?: Env; platform?: NodeJS.Platform; home?: string; fs?: MirrorFs } = {}
): Promise<MirrorChange[]> {
  const env = deps.env ?? process.env
  const fs = deps.fs ?? realFs
  const paths = mirrorPaths(env, deps.platform ?? process.platform, deps.home ?? homedir())
  const changed: MirrorChange[] = []
  const step = async (name: MirrorChange, run: () => Promise<boolean>): Promise<void> => {
    try {
      if (await run()) {
        changed.push(name)
      }
    } catch (error) {
      console.warn(`[mes] Could not update the ${name} mirror config:`, error)
    }
  }

  await step('npm', async () => {
    const text = await fs.read(paths.npmrc)
    if (on) {
      if (env.NPM_CONFIG_REGISTRY || env.npm_config_registry || (text && HAS_REGISTRY.test(text))) {
        return false
      }
      const base = text ?? ''
      await fs.write(
        paths.npmrc,
        base + (base && !base.endsWith('\n') ? '\n' : '') + MES_NPMRC_BLOCK
      )
      return true
    }
    if (!text?.includes(MES_NPMRC_BLOCK)) {
      return false
    }
    const rest = withoutNpmBlock(text)
    await (rest.trim() ? fs.write(paths.npmrc, rest) : fs.remove(paths.npmrc))
    return true
  })

  await step('pip', async () => {
    const text = await fs.read(paths.pipConf)
    if (on) {
      if (env.PIP_INDEX_URL || env.PIP_CONFIG_FILE || text !== null) {
        return false
      }
      for (const other of paths.pipOthers) {
        const otherText = await fs.read(other)
        if (otherText && HAS_INDEX_URL.test(otherText)) {
          return false
        }
      }
      await fs.write(paths.pipConf, MES_PIP_CONF)
      return true
    }
    if (text !== MES_PIP_CONF) {
      return false
    }
    await fs.remove(paths.pipConf)
    return true
  })

  await step('uv', async () => {
    const text = await fs.read(paths.uvToml)
    if (on) {
      if (env.UV_DEFAULT_INDEX || env.UV_INDEX_URL || env.UV_CONFIG_FILE || text !== null) {
        return false
      }
      await fs.write(paths.uvToml, MES_UV_TOML)
      return true
    }
    if (text !== MES_UV_TOML) {
      return false
    }
    await fs.remove(paths.uvToml)
    return true
  })

  return changed
}

/** The setting: on unless the user turned it off. */
export function mesChinaMirrorsOn(settings: { mesChinaMirrors?: boolean }): boolean {
  return settings.mesChinaMirrors !== false
}
