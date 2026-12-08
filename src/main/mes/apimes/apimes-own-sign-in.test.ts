import { describe, expect, it } from 'vitest'
import {
  grokAuthHoldsToken,
  openCodeAuthHoldsCredential,
  openCodeFamilyStore,
  ownLoginMissing
} from './apimes-own-sign-in'

describe('ownLoginMissing', () => {
  const missing = async () => {
    throw new Error('ENOENT')
  }
  const signedIn = async () => JSON.stringify({ 'https://auth.x.ai': { key: 'tok' } })

  it('Grok without auth.json or XAI_API_KEY has no login of its own', async () => {
    expect(await ownLoginMissing('grok', { env: {}, readGrokAuth: missing })).toBe(true)
    expect(
      await ownLoginMissing('grok', { env: { XAI_API_KEY: ' ' }, readGrokAuth: missing })
    ).toBe(true)
    expect(await ownLoginMissing('grok', { env: {}, readGrokAuth: async () => '{}' })).toBe(true)
  })

  it('a Grok sign-in or API key counts', async () => {
    expect(await ownLoginMissing('grok', { env: {}, readGrokAuth: signedIn })).toBe(false)
    expect(
      await ownLoginMissing('grok', { env: { XAI_API_KEY: 'k' }, readGrokAuth: missing })
    ).toBe(false)
  })

  it('other agents leave it to their own listing', async () => {
    expect(await ownLoginMissing('claude', { env: {}, readGrokAuth: missing })).toBe(false)
  })

  it('reads auth.json the way readGrokAuthSession does', () => {
    expect(grokAuthHoldsToken('{"cursor::session":{"key":"t"}}')).toBe(true)
    expect(grokAuthHoldsToken('{"https://auth.x.ai":{"key":""}}')).toBe(false)
    expect(grokAuthHoldsToken('not json')).toBe(false)
  })
})

describe('ownLoginMissing for the OpenCode family', () => {
  const noFile = async () => {
    throw new Error('ENOENT')
  }
  const base = {
    env: {},
    home: '/h',
    readText: noFile,
    fileExists: async () => true,
    readStoredLogin: async () => ({ status: 'missing' as const })
  }

  it('MiMo, Kilo and OpenCode with no auth.json entry and an empty database are signed out', async () => {
    for (const agent of ['mimo-code', 'kilo', 'opencode', 'opencode2']) {
      expect(await ownLoginMissing(agent, base)).toBe(true)
    }
  })

  it('a fresh install with no database yet is signed out', async () => {
    const readStoredLogin = async () => ({ status: 'unreadable' as const })
    expect(
      await ownLoginMissing('kilo', { ...base, fileExists: async () => false, readStoredLogin })
    ).toBe(true)
  })

  it('an auth.json credential, a database sign-in or OPENCODE_AUTH_CONTENT counts', async () => {
    const auth = async () => JSON.stringify({ kilo: { type: 'oauth', access: 'a', refresh: 'r' } })
    expect(await ownLoginMissing('kilo', { ...base, readText: auth })).toBe(false)
    const found = async () => ({ status: 'found' as const })
    expect(await ownLoginMissing('mimo-code', { ...base, readStoredLogin: found })).toBe(false)
    const env = { OPENCODE_AUTH_CONTENT: '{"anthropic":{"type":"api","key":"k"}}' }
    expect(await ownLoginMissing('opencode2', { ...base, env })).toBe(false)
  })

  it('keeps the list when the database will not open', async () => {
    const readStoredLogin = async () => ({ status: 'unreadable' as const })
    expect(await ownLoginMissing('opencode2', { ...base, readStoredLogin })).toBe(false)
  })

  it('reads the stores where the CLIs keep them', () => {
    expect(openCodeFamilyStore('kilo', {}, '/h')).toEqual({
      dataDir: '/h/.local/share/kilo',
      database: '/h/.local/share/kilo/kilo.db'
    })
    expect(openCodeFamilyStore('mimo-code', { MIMOCODE_HOME: '/m' }, '/h')?.dataDir).toBe('/m/data')
    expect(openCodeFamilyStore('opencode2', { XDG_DATA_HOME: '/x' }, '/h')?.database).toBe(
      '/x/opencode/opencode.db'
    )
    expect(openCodeFamilyStore('claude', {}, '/h')).toBeNull()
  })

  it('counts filled api and oauth records only', () => {
    expect(openCodeAuthHoldsCredential('{"a":{"type":"api","key":"k"}}')).toBe(true)
    expect(openCodeAuthHoldsCredential('{"a":{"type":"oauth","access":" "}}')).toBe(false)
    expect(openCodeAuthHoldsCredential('{}')).toBe(false)
  })
})
