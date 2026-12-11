import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { ownListingAcpEnv, ownListingCodexArgs, ownListingEnv } from './apimes-own-catalog-listing'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

const routed = { ANTHROPIC_BASE_URL: 'https://x', ANTHROPIC_AUTH_TOKEN: 'k', A: '1' }

describe('own model listings', () => {
  it('list Claude Code and Codex without the APIMes routing', async () => {
    expect(ownListingEnv(routed)).toEqual({ A: '1' })
    await expect(
      ownListingCodexArgs(['--x', '-c', 'model_provider=mes_apimes', '-c', 'x=1'])
    ).resolves.toEqual(['--x', '-c', 'x=1'])
  })

  it("strips only Cline's and Goose's routing among ACP listings", () => {
    const goose = { GOOSE_PROVIDER: 'custom_apimes', GOOSE_MODEL: 'm', MES_APIMES_KEY: 'k' }
    const resolve = ownListingAcpEnv(() => goose)
    expect(resolve('goose')).toEqual({})
    expect(resolve('pi')).toEqual(goose)
  })

  it('keeps everything in upstream mode', async () => {
    setMesUpstreamTestMode(true)
    expect(ownListingEnv(routed)).toEqual(routed)
    await expect(ownListingCodexArgs(['-c', 'model_provider=mes_apimes'])).resolves.toEqual([
      '-c',
      'model_provider=mes_apimes'
    ])
  })
})
