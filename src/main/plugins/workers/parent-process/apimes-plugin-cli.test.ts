import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { addPluginCli, installWindowsPluginRuntime } from './apimes-plugin-cli'

it('keeps the original worker environment when the profile cannot hold launchers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plugin-cli-'))
  try {
    const profile = join(dir, 'blocked')
    await writeFile(profile, '')
    const env = { APIMES_STUDIO_USER_DATA_PATH: profile, PATH: '/original' }
    const warnings: string[] = []
    await addPluginCli(
      env,
      { isPackaged: () => true, getAppPath: () => dir, getCliLauncherPath: () => process.execPath },
      (level) => warnings.push(level)
    )
    expect(env).toEqual({ APIMES_STUDIO_USER_DATA_PATH: profile, PATH: '/original' })
    expect(warnings).toEqual(['warn'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('keeps the Ensemble no-Node runtime alias private and refreshes it on upgrade', async () => {
  const root = await mkdtemp(join(tmpdir(), '插件 profile '))
  try {
    const dir = join(root, 'plugin-cli')
    const runtime = join(root, 'apimes-studio-runtime.exe')
    const alias = join(dir, 'orca-runtime.exe')
    await mkdir(dir)
    await writeFile(alias, 'previous')
    await writeFile(runtime, 'current')
    const node = await installWindowsPluginRuntime(dir, runtime)
    expect(node).toBe(alias)
    expect(await readFile(node, 'utf8')).toBe('current')
    await expect(readFile(join(root, 'orca-runtime.exe'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
