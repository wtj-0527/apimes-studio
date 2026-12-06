import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { cliCommandName } from '../../../shared/branding/mes-machine-names'
import { getOrcaCliCommandNameForPlatform } from '../../../shared/cli/orca-cli-command-name'
import { getBundledLauncherPath } from './bundled-cli-launcher-path'

const require = createRequire(import.meta.url)

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('CLI command name', () => {
  it('is apimes-studio for every upstream launcher name in Mes builds', () => {
    expect(cliCommandName('orca')).toBe('apimes-studio')
    expect(cliCommandName('orca-ide')).toBe('apimes-studio')
    expect(cliCommandName('orca.exe')).toBe('apimes-studio.exe')
    expect(cliCommandName('orca.cmd')).toBe('apimes-studio.cmd')
    expect(getOrcaCliCommandNameForPlatform('linux')).toBe('apimes-studio')
    expect(getOrcaCliCommandNameForPlatform('win32')).toBe('apimes-studio.cmd')
  })

  it('leaves the dev command, paths and other names alone', () => {
    expect(cliCommandName('orca-dev')).toBe('orca-dev')
    expect(cliCommandName('orcad')).toBe('orcad')
    expect(cliCommandName('/usr/bin/orca')).toBe('/usr/bin/orca')
  })

  it('stays upstream’s for upstream suites', () => {
    setMesUpstreamTestMode(true)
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
    expect(packaged('win')).toContain('bin/apimes-studio.cmd')
    for (const platform of ['linux', 'mac', 'win'] as const) {
      expect(packaged(platform)).not.toContain('bin/orca')
      expect(packaged(platform)).not.toContain('bin/orca-ide')
      expect(packaged(platform)).not.toContain('bin/orca.exe')
      expect(packaged(platform)).not.toContain('bin/orca.cmd')
    }
  })
})
