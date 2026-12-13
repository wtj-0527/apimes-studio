import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import {
  dshCredentialsHoldDeepSeekKey,
  dshOwnKeyEnv,
  dshOwnLoginMissing,
  refreshDshOwnKey
} from './apimes-dsh-own-key'
import { ownLoginMissing } from './apimes-own-sign-in'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(async () => {
  await refreshDshOwnKey(async () => null)
  setApimesUpstreamTestMode(true)
})

const none = async () => null
const noFile = async () => {
  throw new Error('ENOENT')
}

describe('DSH own account', () => {
  it('has no login without a key anywhere (the VM case: only a browser grant on file)', async () => {
    const grantOnly = async () =>
      'version: 1\nrecords:\n  client-connection/browser-session:\n    kind: grant\n    payload: {}\n'
    expect(await dshOwnLoginMissing({}, { readSaved: none, readText: grantOnly })).toBe(true)
    expect(
      await ownLoginMissing('dsh', { env: {}, readSavedDeepSeekKey: none, readText: grantOnly })
    ).toBe(true)
  })

  it('counts DEEPSEEK_API_KEY, the key Settings saved, or one in its credentials file', async () => {
    expect(
      await dshOwnLoginMissing(
        { DEEPSEEK_API_KEY: 'sk-env' },
        { readSaved: none, readText: noFile }
      )
    ).toBe(false)
    expect(
      await dshOwnLoginMissing({}, { readSaved: async () => 'sk-saved', readText: noFile })
    ).toBe(false)
    expect(
      await dshOwnLoginMissing(
        {},
        { readSaved: none, readText: async () => 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-x\n' }
      )
    ).toBe(false)
  })

  it('reads DSH_HOME for the credentials file', async () => {
    const paths: string[] = []
    await dshOwnLoginMissing(
      { DSH_HOME: '/custom/dsh' },
      { readSaved: none, readText: async (path) => (paths.push(path), '') }
    )
    expect(paths).toEqual(['/custom/dsh/.credentials.yaml'])
  })

  it('launches DSH with the saved key, and without it once forgotten', async () => {
    await refreshDshOwnKey(async () => 'sk-saved')
    expect(dshOwnKeyEnv()).toEqual({ DEEPSEEK_API_KEY: 'sk-saved' })
    await refreshDshOwnKey(async () => null)
    expect(dshOwnKeyEnv()).toEqual({})
    await refreshDshOwnKey(async () => {
      throw new Error('sealed elsewhere')
    })
    expect(dshOwnKeyEnv()).toEqual({})
  })

  it('passes no key upstream', async () => {
    setApimesUpstreamTestMode(true)
    await refreshDshOwnKey(async () => 'sk-saved')
    expect(dshOwnKeyEnv()).toEqual({})
  })

  it('reads API-key records of a DeepSeek provider, not grants or other providers', () => {
    expect(
      dshCredentialsHoldDeepSeekKey(
        'records:\n  llm-deepseek-api-key/official:\n    kind: api-key\n    key: k\n    env: DEEPSEEK_API_KEY\n'
      )
    ).toBe(true)
    expect(
      dshCredentialsHoldDeepSeekKey('records:\n  llm-pi-ai/openai:\n    kind: api-key\n')
    ).toBe(false)
    expect(dshCredentialsHoldDeepSeekKey('refs:\n  DEEPSEEK_API_KEY: "  "\n')).toBe(false)
    expect(dshCredentialsHoldDeepSeekKey(': not yaml [')).toBe(false)
  })
})
