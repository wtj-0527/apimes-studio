import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { cliCommandName } from '../../../shared/branding/apimes-machine-names'
import { getOrcaCliCommandNameForPlatform } from '../../../shared/cli/orca-cli-command-name'
import { getBundledLauncherPath } from './bundled-cli-launcher-path'

const require = createRequire(import.meta.url)

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('CLI command name', () => {
  it('is apimes for every upstream launcher name in APIMes builds', () => {
    expect(cliCommandName('orca')).toBe('apimes')
    expect(cliCommandName('orca-ide')).toBe('apimes')
    expect(cliCommandName('orca.exe')).toBe('apimes.exe')
    expect(cliCommandName('orca.cmd')).toBe('apimes.cmd')
    expect(getOrcaCliCommandNameForPlatform('linux')).toBe('apimes')
    expect(getOrcaCliCommandNameForPlatform('win32')).toBe('apimes.cmd')
  })

  it('leaves the dev command, paths and other names alone', () => {
    expect(cliCommandName('orca-dev')).toBe('orca-dev')
    expect(cliCommandName('orcad')).toBe('orcad')
    expect(cliCommandName('/usr/bin/orca')).toBe('/usr/bin/orca')
  })

  it('stays upstream’s for upstream suites', () => {
    setApimesUpstreamTestMode(true)
    expect(cliCommandName('orca-ide')).toBe('orca-ide')
    expect(getOrcaCliCommandNameForPlatform('win32')).toBe('orca.cmd')
  })

  it('names the launcher files the release config packages', () => {
    const config = require('../../../../config/apimes-builder.config.cjs')
    const packaged = (platform: 'linux' | 'mac' | 'win'): string[] =>
      config[platform].extraResources
        .filter((resource: unknown) => typeof resource === 'object' && resource !== null)
        .map((resource: { to: string }) => resource.to)
    const resources = '/app/resources'
    const launcher = (platform: NodeJS.Platform): string =>
      getBundledLauncherPath(platform, resources)!
        .slice(resources.length + 1)
        .replaceAll('\\', '/')

    expect(packaged('linux')).toContain(launcher('linux'))
    expect(packaged('mac')).toContain(launcher('darwin'))
    expect(packaged('win')).toContain(launcher('win32'))
    expect(packaged('win')).toContain('bin/apimes.cmd')
    for (const platform of ['linux', 'mac', 'win'] as const) {
      expect(packaged(platform)).not.toContain('bin/orca')
      expect(packaged(platform)).not.toContain('bin/orca-ide')
      expect(packaged(platform)).not.toContain('bin/orca.exe')
      expect(packaged(platform)).not.toContain('bin/orca.cmd')
    }
  })
})
