import { expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { resolveOrcadReleaseTarget } from './orcad-release-source'
import { fetchOrcadReleasePublishedAtMs } from './orcad-release-age-policy'

const digest = 'a'.repeat(64)
it('refuses a moved nightly, incomplete checksums and cross-repository redirects', async () => {
  setApimesUpstreamTestMode(false)
  try {
    const pin = { arch: 'x64' as const, targetTag: 'v0.0.3-nightly.265' }
    const published_at = '2026-12-01T00:00:00Z'
    const age = (version: string) =>
      fetchOrcadReleasePublishedAtMs(pin.targetTag, async (url) =>
        url === 'https://api.github.com/repos/wtj-0527/apimes-studio/releases/tags/apimes-nightly'
          ? Response.json({
              tag_name: 'apimes-nightly',
              name: `APIMes Studio ${version} (123abcd)`,
              published_at
            })
          : new Response(null, { status: 404 })
      )
    expect(await age('0.0.3-nightly.265')).toBe(Date.parse(published_at))
    expect(await age('0.0.3-nightly.266')).toBeNull()
    const sums = `# version 0.0.3-nightly.265\n${digest}  apimes-studio-server-linux-x64.tar.gz\n`
    await expect(
      resolveOrcadReleaseTarget({ ...pin, fetcher: async () => new Response(sums) })
    ).resolves.toMatchObject({ available: false, reason: 'asset-missing' })
    await expect(
      resolveOrcadReleaseTarget({
        ...pin,
        fetcher: async () => new Response(sums.replace('.265', '.266'))
      })
    ).rejects.toThrow('version mismatch')
    await expect(
      resolveOrcadReleaseTarget({
        ...pin,
        fetcher: async () => Response.redirect('https://github.com/stablyai/orca/releases/latest')
      })
    ).rejects.toThrow('repository')
    await expect(
      resolveOrcadReleaseTarget({
        ...pin,
        fetcher: async () =>
          new Response(`${sums}${digest}  apimes-studio-server-linux-arm64.tar.gz\n`)
      })
    ).resolves.toMatchObject({
      available: true,
      release: { tag: 'apimes-nightly', version: '0.0.3-nightly.265' }
    })
  } finally {
    setApimesUpstreamTestMode(true)
  }
})
