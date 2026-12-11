// Mes fork layer (docs/mes/FORK.md): repo config, git markers and the app's own data folders carry
// APIMes Studio's name; nothing named after Orca is read.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'

let dir: string

beforeEach(() => {
  setMesUpstreamTestMode(false)
  vi.resetModules()
  dir = mkdtempSync(join(tmpdir(), 'mes-repo-names-'))
})
afterEach(() => {
  setMesUpstreamTestMode(true)
  rmSync(dir, { recursive: true, force: true })
})

describe('repo config file', () => {
  it('is apimes-studio.yaml; a repo’s orca.yaml is not read', async () => {
    const { loadHooks, hasHooksFile, orcaYamlPath } = await import('../workspace-hooks/hooks')
    expect(orcaYamlPath(dir)).toBe(join(dir, 'apimes-studio.yaml'))
    writeFileSync(join(dir, 'orca.yaml'), 'scripts:\n  setup: echo orca\n')
    expect(hasHooksFile(dir)).toBe(false)
    writeFileSync(join(dir, 'apimes-studio.yaml'), 'scripts:\n  setup: echo own\n')
    expect(loadHooks(dir)?.scripts.setup?.trim()).toBe('echo own')
  })

  it('is named apimes-studio.yaml in copy', async () => {
    const { applyMesBrand } = await import('../../shared/branding/mes-brand')
    expect(applyMesBrand('`orca.yaml` scripts are shared; see .orca/issue-command')).toBe(
      '`apimes-studio.yaml` scripts are shared; see .apimes-studio/issue-command'
    )
  })
})

describe('worktree trash', () => {
  it('names and sweeps only apimes-studio siblings', async () => {
    const { isWorktreeTrashPath, createWorktreeTrashSiblingPath } =
      await import('../workspaces/removal/worktree-trash-rename')
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e'
    expect(createWorktreeTrashSiblingPath(join(dir, 'wt'))).toContain('.apimes-studio-trash-')
    expect(isWorktreeTrashPath(join(dir, `.apimes-studio-trash-${uuid}`))).toBe(true)
    expect(isWorktreeTrashPath(join(dir, `.orca-trash-${uuid}`))).toBe(false)
  })
})
