import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PROXY_ENVIRONMENT_KEYS } from '../../../shared/network/network-proxy'
import { setNetworkProxySettingsSource } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { setDefaultProxySessionResolver } from '../../network/electron-default-proxy-session'
import { runPluginGit } from './plugin-git-repository'

it('routes real Git CONNECT requests through only the selected proxy after URL rewrites', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-proxy-'))
  const hits: string[] = []
  const servers = ['system', 'settings', 'shell', 'git'].map((name) => {
    const server = createServer()
    server.on('connect', (req, socket) => {
      hits.push(`${name} ${req.url}`)
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nConnection: close\r\n\r\n')
    })
    return server
  })
  try {
    const urls = await Promise.all(
      servers.map(async (server) => {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
        const address = server.address()
        if (!address || typeof address === 'string') {
          throw new Error('Missing listener')
        }
        return `http://127.0.0.1:${address.port}`
      })
    )
    for (const key of PROXY_ENVIRONMENT_KEYS) {
      vi.stubEnv(key, undefined)
    }
    const config = join(root, 'gitconfig')
    vi.stubEnv('GIT_CONFIG_GLOBAL', config)
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    const rewrite = '[url "https://mirror.invalid/"]\n insteadOf = https://source.invalid/\n'
    await writeFile(config, rewrite)
    const targets: string[] = []
    let pac = `PROXY 127.0.0.1:1; PROXY ${new URL(urls[0]!).host}`
    const session = {
      resolveProxy: async (url: string) => {
        targets.push(url)
        return pac
      },
      setProxy: async () => {}
    }
    setDefaultProxySessionResolver(() => session)
    const request = async (expected?: string) => {
      await expect(
        runPluginGit(['ls-remote', '--', 'https://source.invalid/repo'], root)
      ).rejects.toThrow()
      expect(hits.splice(0)).toEqual(expected ? [`${expected} mirror.invalid:443`] : [])
    }
    await request('system')
    expect(targets).toEqual(['https://mirror.invalid/repo'])
    vi.stubEnv('GIT_ALLOW_PROTOCOL', 'https')
    await expect(
      runPluginGit(['ls-remote', '--', 'ssh://source.invalid/repo'], root)
    ).rejects.toThrow()
    await runPluginGit(['version'], root)
    expect(targets).toHaveLength(1)
    pac = 'DIRECT'
    await request()
    setNetworkProxySettingsSource(() => ({ httpProxyUrl: urls[1]!, httpProxyBypassRules: '' }))
    await request('settings')
    vi.stubEnv('NO_PROXY', 'mirror.invalid')
    await request()
    vi.stubEnv('NO_PROXY', undefined)
    vi.stubEnv('ALL_PROXY', urls[2])
    await request('shell')
    vi.stubEnv('https_proxy', urls[2])
    await request('shell')
    await writeFile(config, `${rewrite}[http]\n proxy = ${urls[3]}\n`)
    await request('git')
    await writeFile(config, `${rewrite}[http]\n proxy =\n`)
    await request()
  } finally {
    setDefaultProxySessionResolver(null)
    setNetworkProxySettingsSource(null)
    vi.unstubAllEnvs()
    for (const server of servers) {
      server.close()
    }
    await rm(root, { recursive: true, force: true })
  }
})
