import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'
import {
  isUpstreamProjectUrl,
  apimesOpensExternalUrl,
  apimesShowsUpstreamCommunity
} from './apimes-links'

describe('APIMes links', () => {
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it("recognises Orca's own sites, community and support mailbox", () => {
    for (const url of [
      'https://orca.dev/docs',
      'https://www.onorca.dev/privacy',
      'https://share.onorca.dev/a/x',
      'https://github.com/stablyai/orca',
      'https://github.com/stablyai/orca/releases',
      'https://discord.gg/fzjDKHxv8Q',
      'https://x.com/orca_build',
      'mailto:help@stably.ai'
    ]) {
      expect(isUpstreamProjectUrl(url), url).toBe(true)
      expect(apimesOpensExternalUrl(url), url).toBe(false)
    }
  })

  it('opens every other link', () => {
    for (const url of [
      'https://www.apimes.com/token-plan',
      'https://github.com/stablyai/orca-fork-of-someone',
      'https://github.com/wtj-0527/apimes',
      'https://notorca.dev',
      'not a url'
    ]) {
      expect(isUpstreamProjectUrl(url), url).toBe(false)
      expect(apimesOpensExternalUrl(url), url).toBe(true)
    }
    expect(apimesShowsUpstreamCommunity()).toBe(false)
  })

  it('leaves upstream behavior to upstream tests', () => {
    setApimesUpstreamTestMode(true)
    expect(apimesOpensExternalUrl('https://orca.dev/docs')).toBe(true)
    expect(apimesShowsUpstreamCommunity()).toBe(true)
  })
})
