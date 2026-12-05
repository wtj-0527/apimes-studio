import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMesBrand } from './mes-brand'
import { setMesUpstreamTestMode } from './mes-fork-mode'
import {
  escapeForRegExp,
  orcaHomeDirName,
  orcaRemoteDirName,
  orcaShareDirName,
  orcaUserDirName,
  orcaXdgDataDirName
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
      ['.orca', '.orca-remote', 'orca', 'orca']
    )
  })

  it('escape for a RegExp', () => {
    expect(new RegExp(`^${escapeForRegExp(orcaHomeDirName())}$`).test('.apimes-studio')).toBe(true)
    expect(new RegExp(`^${escapeForRegExp(orcaHomeDirName())}$`).test('xapimes-studio')).toBe(false)
  })

  it('show in copy that names the folders', () => {
    expect(applyMesBrand('Check orcad.log under ~/.orca-remote/server.')).toBe(
      'Check orcad.log under ~/.apimes-studio-remote/server.'
    )
    expect(applyMesBrand('A bot lives in ~/.orca/bots.')).toBe(
      'A bot lives in ~/.apimes-studio/bots.'
    )
  })
})
