import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyApimesBrand } from './apimes-brand'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'
import {
  escapeForRegExp,
  orcaHomeDirName,
  orcaRemoteDirName,
  orcaShareDirName,
  orcaUserDirName,
  orcaXdgDataDirName,
  withOrcaHomeDir
} from './apimes-machine-names'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('machine folder names', () => {
  it('are APIMes Studio’s own in APIMes builds, so nothing is shared with an installed Orca', () => {
    expect(orcaHomeDirName()).toBe('.apimes-studio')
    expect(orcaRemoteDirName()).toBe('.apimes-studio-remote')
    expect(orcaShareDirName()).toBe('apimes-studio')
    expect(orcaXdgDataDirName()).toBe('APIMes Studio')
    expect(orcaUserDirName()).toBe('apimes-studio')
  })

  it('stay Orca’s for upstream suites', () => {
    setApimesUpstreamTestMode(true)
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
    setApimesUpstreamTestMode(true)
    expect(withOrcaHomeDir(/\.orca\/x/).test('~/.orca/x')).toBe(true)
  })

  it('show in copy that names the folders', () => {
    expect(applyApimesBrand('Check apimes-studiod.log under ~/.apimes-studio-remote/server.')).toBe(
      'Check apimes-studiod.log under ~/.apimes-studio-remote/server.'
    )
    expect(applyApimesBrand('A bot lives in ~/.orca/bots.')).toBe(
      'A bot lives in ~/.apimes-studio/bots.'
    )
  })
})

describe('names written into the user’s and their agents’ folders', () => {
  it('say apimes-studio', async () => {
    const { orcaFileName, orcaMarkerText } = await import('./apimes-machine-names')
    expect(orcaFileName('.cline/rules/orca.md')).toBe('.cline/rules/apimes-studio.md')
    expect(orcaMarkerText('# >>> orca-x (managed by Orca) >>>')).toBe(
      '# >>> apimes-studio-x (managed by APIMes Studio) >>>'
    )
    setApimesUpstreamTestMode(true)
    expect(orcaFileName('orca.json')).toBe('orca.json')
  })
})
