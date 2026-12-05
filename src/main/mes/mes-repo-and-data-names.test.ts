// Mes fork layer (docs/mes/FORK.md): repo config, git markers, the agent view and the app's own data
// folders carry APIMes Studio's name; what an earlier build left under Orca's is still taken.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  it('is apimes-studio.yaml, and a repo’s orca.yaml is still read', async () => {
    const { loadHooks, hasHooksFile, orcaYamlPath } = await import('../workspace-hooks/hooks')
    expect(orcaYamlPath(dir)).toBe(join(dir, 'apimes-studio.yaml'))
    expect(hasHooksFile(dir)).toBe(false)
    writeFileSync(join(dir, 'orca.yaml'), 'scripts:\n  setup: echo legacy\n')
    expect(loadHooks(dir)?.scripts.setup?.trim()).toBe('echo legacy')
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
  it('names new siblings apimes-studio and still sweeps Orca-named ones', async () => {
    const { isWorktreeTrashPath, createWorktreeTrashSiblingPath } =
      await import('../workspaces/removal/worktree-trash-rename')
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e'
    expect(createWorktreeTrashSiblingPath(join(dir, 'wt'))).toContain('.apimes-studio-trash-')
    expect(isWorktreeTrashPath(join(dir, `.apimes-studio-trash-${uuid}`))).toBe(true)
    expect(isWorktreeTrashPath(join(dir, `.orca-trash-${uuid}`))).toBe(true)
    expect(isWorktreeTrashPath(join(dir, `.other-trash-${uuid}`))).toBe(false)
  })
})

describe('app data folders', () => {
  it('rename an earlier build’s .orca folder once', async () => {
    const { adoptLegacyOrcaDirs } = await import('./mes-legacy-orca-dirs')
    const bot = join(dir, 'bots', 'b1')
    mkdirSync(join(bot, '.orca'), { recursive: true })
    writeFileSync(join(bot, '.orca', 'bot-tools.json'), '{"servers":[]}')
    await adoptLegacyOrcaDirs([], [join(dir, 'bots')])
    expect(readFileSync(join(bot, '.apimes-studio', 'bot-tools.json'), 'utf8')).toBe(
      '{"servers":[]}'
    )
    expect(existsSync(join(bot, '.orca'))).toBe(false)
  })
})

describe('Claude agent view', () => {
  it('moves an earlier build’s marker and shortcut to the current command', async () => {
    const { moveLegacyClaudeAgentView } =
      await import('../claude/agent-view/agent-view-legacy-names')
    writeFileSync(
      join(dir, 'orca-agent-view.json'),
      JSON.stringify({ owner: 'stablyai/orca/claude-agent-view', setup: 'attempted' })
    )
    writeFileSync(
      join(dir, 'keybindings.json'),
      JSON.stringify({
        bindings: [{ context: 'Chat', bindings: { 'ctrl+alt+g': 'command:orca-agent-view' } }]
      })
    )
    await moveLegacyClaudeAgentView(dir)
    expect(existsSync(join(dir, 'orca-agent-view.json'))).toBe(false)
    expect(
      JSON.parse(readFileSync(join(dir, 'apimes-studio-agent-view.json'), 'utf8'))
    ).toMatchObject({
      owner: 'stablyai/apimes-studio/claude-agent-view'
    })
    expect(
      JSON.parse(readFileSync(join(dir, 'keybindings.json'), 'utf8')).bindings[0].bindings
    ).toEqual({
      'ctrl+alt+g': 'command:apimes-studio-agent-view'
    })
  })
})
