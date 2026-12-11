import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import {
  orcaFileName,
  orcaRefNamespace,
  terminalProgramName
} from '../../shared/branding/mes-machine-names'
import {
  removeLegacyAmpPlugin,
  removeLegacyClaudeHookPlugin,
  removeOwnLegacyHermesPlugins
} from './mes-legacy-agent-integrations'

describe('names agents and the OS see', () => {
  beforeEach(() => setMesUpstreamTestMode(false))
  afterEach(() => setMesUpstreamTestMode(true))

  it('carry APIMes Studio, not Orca', () => {
    expect(terminalProgramName()).toBe('APIMes-Studio')
    expect(orcaRefNamespace()).toBe('apimes-studio')
    expect(orcaFileName('orca-status')).toBe('apimes-studio-status')
    expect(orcaFileName('orca-sessions')).toBe('apimes-studio-sessions')
    expect(orcaFileName('orca-agent-status.ts')).toBe('apimes-studio-agent-status.ts')
  })

  it('keep Orca names in upstream suites', () => {
    setMesUpstreamTestMode(true)
    expect(terminalProgramName()).toBe('Orca')
    expect(orcaRefNamespace()).toBe('orca')
  })
})

describe('integrations an earlier build installed under Orca names', () => {
  let root: string
  beforeEach(() => {
    setMesUpstreamTestMode(false)
    root = mkdtempSync(join(tmpdir(), 'mes-legacy-agents-'))
  })
  afterEach(() => {
    setMesUpstreamTestMode(true)
    rmSync(root, { recursive: true, force: true })
  })

  it('drops the old Claude hook plugin folder in the data folder', async () => {
    const legacy = join(root, 'claude-hook-plugin', 'orca-status-hooks')
    mkdirSync(legacy, { recursive: true })
    await removeLegacyClaudeHookPlugin(root)
    expect(existsSync(legacy)).toBe(false)
  })

  it("removes this app's old Amp plugin and leaves Orca's", async () => {
    const legacy = join(root, 'orca-agent-status.ts')
    writeFileSync(legacy, 'const token = process.env.APIMES_STUDIO_AGENT_HOOK_TOKEN')
    await removeLegacyAmpPlugin(root)
    expect(existsSync(legacy)).toBe(false)

    writeFileSync(legacy, 'const token = process.env.ORCA_AGENT_HOOK_TOKEN')
    await removeLegacyAmpPlugin(root)
    expect(existsSync(legacy)).toBe(true)
  })

  it("removes this app's old Hermes plugin and its enabled entry, in every profile", async () => {
    const writePlugin = (home: string, env: string) => {
      mkdirSync(join(home, 'plugins', 'orca-status'), { recursive: true })
      writeFileSync(join(home, 'plugins', 'orca-status', '__init__.py'), `os.environ["${env}"]`)
      writeFileSync(
        join(home, 'config.yaml'),
        'plugins:\n  enabled:\n    - other\n    - orca-status\n    - apimes-studio-status\n'
      )
    }
    const profile = join(root, 'profiles', 'work')
    writePlugin(root, 'APIMES_STUDIO_AGENT_HOOK_TOKEN')
    writePlugin(profile, 'ORCA_AGENT_HOOK_TOKEN')

    await removeOwnLegacyHermesPlugins(root)

    expect(existsSync(join(root, 'plugins', 'orca-status'))).toBe(false)
    const config = readFileSync(join(root, 'config.yaml'), 'utf8')
    expect(config).not.toContain('- orca-status')
    expect(config).toContain('- other')
    expect(config).toContain('- apimes-studio-status')
    // Orca's own copy in another profile stays.
    expect(existsSync(join(profile, 'plugins', 'orca-status'))).toBe(true)
    expect(readFileSync(join(profile, 'config.yaml'), 'utf8')).toContain('- orca-status')
  })
})
