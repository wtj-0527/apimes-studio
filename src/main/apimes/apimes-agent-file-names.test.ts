// APIMes fork layer (docs/apimes/FORK.md): the files APIMes Studio writes into folders it shares with the
// user and their agents carry its own name; Orca's files are never touched.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'

let dir: string

beforeEach(() => {
  setApimesUpstreamTestMode(false)
  vi.resetModules()
  dir = mkdtempSync(join(tmpdir(), 'apimes-agent-files-'))
})
afterEach(() => {
  setApimesUpstreamTestMode(true)
  rmSync(dir, { recursive: true, force: true })
})

describe('folder context files', () => {
  it('carry APIMes Studio’s header and are rewritten as its own', async () => {
    const { writeFolderContextFile } = await import('../acp/launch/acp-folder-context-file')
    await writeFolderContextFile(dir, 'AGENTS.local.md', 'Devin', 'old')
    await writeFolderContextFile(dir, 'AGENTS.local.md', 'Devin', 'new')
    expect(readFileSync(join(dir, 'AGENTS.local.md'), 'utf8')).toBe(
      '<!-- APIMes Studio writes this file for Devin chats in this folder; edits are replaced. -->\n\nnew\n'
    )
  })

  it('keep the user’s text beside APIMes Studio’s block', async () => {
    const { writeFolderContextFile, removeFolderContextFile } =
      await import('../acp/launch/acp-folder-context-file')
    writeFileSync(join(dir, 'QWEN.md'), 'mine\n')
    await writeFolderContextFile(dir, 'QWEN.md', 'Qwen Code', 'new')
    expect(readFileSync(join(dir, 'QWEN.md'), 'utf8')).toBe(
      'mine\n\n<!-- apimes-studio:begin -->\nnew\n<!-- apimes-studio:end -->\n'
    )
    await removeFolderContextFile(dir, 'QWEN.md', 'Qwen Code')
    expect(readFileSync(join(dir, 'QWEN.md'), 'utf8')).toBe('mine\n')
  })
})

describe('Kimi and DSH managed blocks', () => {
  it('Kimi: the block carries APIMes Studio’s markers', async () => {
    const { applyManagedKimiHooks } = await import('../kimi/kimi-hook-config-toml')
    const next = applyManagedKimiHooks('default_model = "k2"\n', '/bin/true', () => false)
    expect(next?.text).not.toContain('orca')
    expect(next?.text).toContain(
      '# >>> apimes-studio-managed-kimi-hooks (managed by APIMes Studio; do not edit) >>>'
    )
    expect(next?.text.startsWith('default_model = "k2"')).toBe(true)
  })

  it('DSH: the region carries APIMes Studio’s markers and id', async () => {
    const { applyManagedDshPatch, readManagedDshHooksConfigPath } =
      await import('../dsh/dsh-home-patch')
    const first = applyManagedDshPatch('', '/old') ?? ''
    const next = applyManagedDshPatch(first, '/new') ?? ''
    expect(next).not.toContain('orca')
    expect(next).toContain('id: apimes-studio-agent-hooks')
    expect(readManagedDshHooksConfigPath(next)).toBe('/new')
  })
})

describe('Copilot hook file', () => {
  it('is hooks/apimes-studio.json', async () => {
    const { copilotHookFileName } = await import('../copilot/copilot-hook-file-name')
    expect(copilotHookFileName()).toBe('apimes-studio.json')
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
