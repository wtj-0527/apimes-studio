import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMesBrand } from './mes-brand'
import { setMesUpstreamTestMode } from './mes-fork-mode'
import {
  escapeForRegExp,
  orcaHomeDirName,
  orcaRemoteDirName,
  orcaShareDirName,
  orcaUserDirName,
  orcaXdgDataDirName,
  withOrcaHomeDir
} from './mes-machine-names'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('machine folder names', () => {
  it('are APIMes Studio’s own in Mes builds, so nothing is shared with an installed Orca', () => {
    expect(orcaHomeDirName()).toBe('.apimes-studio')
    expect(orcaRemoteDirName()).toBe('.apimes-studio-remote')
    expect(orcaShareDirName()).toBe('apimes-studio')
    expect(orcaXdgDataDirName()).toBe('APIMes Studio')
    expect(orcaUserDirName()).toBe('apimes-studio')
  })

  it('stay Orca’s for upstream suites', () => {
    setMesUpstreamTestMode(true)
    expect([orcaHomeDirName(), orcaRemoteDirName(), orcaShareDirName(), orcaUserDirName()]).toEqual(
      ['.orca', '.apimes-studio-remote', 'orca', 'orca']
    )
  })

  it('escape for a RegExp', () => {
    expect(new RegExp(`^${escapeForRegExp(orcaHomeDirName())}$`).test('.apimes-studio')).toBe(true)
    expect(new RegExp(`^${escapeForRegExp(orcaHomeDirName())}$`).test('xapimes-studio')).toBe(false)
  })

  it('swap the home folder into upstream hook patterns', () => {
    const hooks = withOrcaHomeDir(/[\\/]\.orca[\\/]agent-hooks[\\/]/i)
    expect(hooks.flags).toBe('i')
    expect(hooks.test('C:\\Users\\dev\\.APIMES-STUDIO\\agent-hooks\\codex-hook.cmd')).toBe(true)
    expect(hooks.test('/home/dev/.orca/agent-hooks/codex-hook.sh')).toBe(false)
    setMesUpstreamTestMode(true)
    expect(withOrcaHomeDir(/\.orca\/x/).test('~/.orca/x')).toBe(true)
  })

  it('show in copy that names the folders', () => {
    expect(applyMesBrand('Check orcad.log under ~/.apimes-studio-remote/server.')).toBe(
      'Check orcad.log under ~/.apimes-studio-remote/server.'
    )
    expect(applyMesBrand('A bot lives in ~/.orca/bots.')).toBe(
      'A bot lives in ~/.apimes-studio/bots.'
    )
  })
})

describe('names written into the user’s and their agents’ folders', () => {
  it('say apimes-studio, and Orca’s are still recognised as an earlier build’s', async () => {
    const { orcaFileName, orcaFileNames, orcaMarkerTexts } = await import('./mes-machine-names')
    expect(orcaFileName('.cline/rules/orca.md')).toBe('.cline/rules/apimes-studio.md')
    expect(orcaFileNames('orca.json')).toEqual(['apimes-studio.json', 'orca.json'])
    expect(orcaMarkerTexts('# >>> orca-x (managed by Orca) >>>')).toEqual([
      '# >>> apimes-studio-x (managed by APIMes Studio) >>>',
      '# >>> orca-x (managed by Orca) >>>'
    ])
    setMesUpstreamTestMode(true)
    expect(orcaFileNames('orca.json')).toEqual(['orca.json'])
  })
})
