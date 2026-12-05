// Mes fork layer (docs/mes/FORK.md): the files APIMes Studio writes into folders it shares with the
// user and their agents carry its own name, and what builds before the rename wrote under Orca's
// names is taken over (replaced or removed), so nothing runs twice.
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'

let dir: string

beforeEach(() => {
  setMesUpstreamTestMode(false)
  vi.resetModules()
  dir = mkdtempSync(join(tmpdir(), 'mes-agent-files-'))
})
afterEach(() => {
  setMesUpstreamTestMode(true)
  rmSync(dir, { recursive: true, force: true })
})

describe('folder context files', () => {
  it('rewrite a file an earlier build wrote under Orca’s header with APIMes Studio’s', async () => {
    const { writeFolderContextFile } = await import('../acp/launch/acp-folder-context-file')
    const legacy =
      '<!-- Orca writes this file for Devin chats in this folder; edits are replaced. -->\n\nold\n'
    writeFileSync(join(dir, 'AGENTS.local.md'), legacy)
    await writeFolderContextFile(dir, 'AGENTS.local.md', 'Devin', 'new')
    expect(readFileSync(join(dir, 'AGENTS.local.md'), 'utf8')).toBe(
      '<!-- APIMes Studio writes this file for Devin chats in this folder; edits are replaced. -->\n\nnew\n'
    )
  })

  it('replace an Orca-marked block in the user’s file, keeping their text', async () => {
    const { writeFolderContextFile, removeFolderContextFile } =
      await import('../acp/launch/acp-folder-context-file')
    writeFileSync(join(dir, 'QWEN.md'), 'mine\n\n<!-- orca:begin -->\nold\n<!-- orca:end -->\n')
    await writeFolderContextFile(dir, 'QWEN.md', 'Qwen Code', 'new')
    expect(readFileSync(join(dir, 'QWEN.md'), 'utf8')).toBe(
      'mine\n\n<!-- apimes-studio:begin -->\nnew\n<!-- apimes-studio:end -->\n'
    )
    await removeFolderContextFile(dir, 'QWEN.md', 'Qwen Code')
    expect(readFileSync(join(dir, 'QWEN.md'), 'utf8')).toBe('mine\n')
  })
})

describe('Kimi and DSH managed blocks', () => {
  it('Kimi: an Orca-marked block goes and APIMes Studio’s takes its place', async () => {
    const { applyManagedKimiHooks } = await import('../kimi/kimi-hook-config-toml')
    const legacy = [
      'default_model = "k2"',
      '',
      '# >>> orca-managed-kimi-hooks (managed by Orca; do not edit) >>>',
      '# <<< orca-managed-kimi-hooks <<<',
      ''
    ].join('\n')
    const next = applyManagedKimiHooks(legacy, '/bin/true', () => false)
    expect(next?.text).not.toContain('orca')
    expect(next?.text).toContain(
      '# >>> apimes-studio-managed-kimi-hooks (managed by APIMes Studio; do not edit) >>>'
    )
    expect(next?.text.startsWith('default_model = "k2"')).toBe(true)
  })

  it('DSH: an Orca-marked region is replaced in place', async () => {
    const { applyManagedDshPatch, readManagedDshHooksConfigPath } =
      await import('../dsh/dsh-home-patch')
    const legacy = [
      '# >>> orca-managed-dsh-hooks (managed by Orca; do not edit) >>>',
      '- insert:',
      '    - id: orca-agent-hooks',
      "      name: 'x'",
      '      config:',
      "        configPath: '/old'",
      '# <<< orca-managed-dsh-hooks <<<',
      ''
    ].join('\n')
    const next = applyManagedDshPatch(legacy, '/new') ?? ''
    expect(next).not.toContain('orca')
    expect(next).toContain('id: apimes-studio-agent-hooks')
    expect(readManagedDshHooksConfigPath(next)).toBe('/new')
  })
})

describe('Copilot hook file', () => {
  it('is hooks/apimes-studio.json; this app’s entries leave Orca’s hooks/orca.json', async () => {
    const { copilotHookFileName, removeLegacyCopilotHooks } =
      await import('../copilot/copilot-legacy-hook-file')
    const { getManagedCommand, getManagedHookDefinition } =
      await import('../copilot/copilot-managed-hook-definitions')
    const { getManagedScriptFileName } = await import('../copilot/copilot-managed-script')
    expect(copilotHookFileName()).toBe('apimes-studio.json')
    const script = getManagedScriptFileName()
    const own = getManagedHookDefinition(
      getManagedCommand(join('/home/u/.apimes-studio/agent-hooks', script), 'sessionStart')
    )
    const orcas = getManagedHookDefinition(
      getManagedCommand(join('/home/u/.orca/agent-hooks', script), 'sessionStart')
    )
    mkdirSync(join(dir, 'hooks'))
    const legacyPath = join(dir, 'hooks', 'orca.json')
    writeFileSync(legacyPath, JSON.stringify({ version: 1, hooks: { sessionStart: [own, orcas] } }))
    await removeLegacyCopilotHooks(dir)
    expect(JSON.parse(readFileSync(legacyPath, 'utf8')).hooks).toEqual({ sessionStart: [orcas] })

    writeFileSync(legacyPath, JSON.stringify({ version: 1, hooks: { sessionStart: [own] } }))
    await removeLegacyCopilotHooks(dir)
    expect(existsSync(legacyPath)).toBe(false)
  })
})

describe('Pi extensions', () => {
  it('carry APIMes Studio’s names and marker', async () => {
    const { APIMES_STUDIO_PI_EXTENSION_FILE } =
      await import('../pi/managed-extensions/titlebar-extension-source')
    const { APIMES_STUDIO_MANAGED_EXTENSION_MARKER } =
      await import('../pi/managed-extensions/titlebar-extension-service')
    expect(APIMES_STUDIO_PI_EXTENSION_FILE).toBe('apimes-studio-titlebar-spinner.ts')
    expect(APIMES_STUDIO_MANAGED_EXTENSION_MARKER).toBe('@apimes-studio-managed-pi-extension')
  })
})
