import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../src/shared/branding/apimes-fork-mode'
import { extractPairingCodeFromUrl } from './pairing'

// APIMes Studio desktops write apimes-studio://pair?code=… (orcaUrlScheme() in APIMes mode).
describe('pairing URLs in APIMes Studio', () => {
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it('reads the code from the desktop QR and deep link', () => {
    expect(extractPairingCodeFromUrl('apimes-studio://pair?code=abc_-1')).toBe('abc_-1')
    expect(extractPairingCodeFromUrl('  APIMES-STUDIO://pair/?code=xyz  ')).toBe('xyz')
    expect(extractPairingCodeFromUrl('apimes-studio://pair#frag')).toBe('frag')
  })

  it('rejects other schemes and hosts', () => {
    expect(extractPairingCodeFromUrl('orca://pair?code=abc')).toBeNull()
    expect(extractPairingCodeFromUrl('apimes-studio://other?code=abc')).toBeNull()
    expect(extractPairingCodeFromUrl('https://download.apimes.com/')).toBeNull()
  })
})
