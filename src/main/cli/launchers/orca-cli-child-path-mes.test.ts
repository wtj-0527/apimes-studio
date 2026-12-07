import { afterEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { getBundledLauncherPath } from '../packaged-assets/bundled-cli-launcher-path'
import { prependOrcaCliDirToChildPath } from './orca-cli-child-path'

afterEach(() => setMesUpstreamTestMode(true))

describe('APIMes Studio CLI command in packaged children', () => {
  it.each(['darwin', 'win32'] as const)(
    'names the bundled launcher on %s, where the skills cannot guess its file name',
    (platform) => {
      setMesUpstreamTestMode(false)
      const env: Record<string, string> = { PATH: '/usr/bin' }
      const launcher = prependOrcaCliDirToChildPath(env, {
        isPackaged: true,
        userDataPath: '/data',
        resourcesPath: '/res',
        platform
      })
      expect(launcher).toBe(getBundledLauncherPath(platform, '/res'))
      expect(env.APIMES_STUDIO_CLI_COMMAND).toBe(launcher)
    }
  )

  it('leaves upstream behavior alone in upstream test mode', () => {
    const env: Record<string, string> = { PATH: '/usr/bin' }
    prependOrcaCliDirToChildPath(env, {
      isPackaged: true,
      userDataPath: '/data',
      resourcesPath: '/res',
      platform: 'darwin'
    })
    expect(env.APIMES_STUDIO_CLI_COMMAND).toBeUndefined()
  })
})
