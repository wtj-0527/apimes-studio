import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { addPluginCli } from './apimes-plugin-cli'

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
