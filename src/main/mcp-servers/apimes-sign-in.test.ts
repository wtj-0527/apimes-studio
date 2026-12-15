import { it, expect } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
it('recognizes a wrapped branded relay failure as host authorization', async () => {
  setApimesUpstreamTestMode(false)
  const { SIGN_IN_NEEDED } = await import('../bots/tool-relay/bot-tool-relay-sign-in-answer')
  const { SessionMcpTools } = await import('./session-mcp-tools')
  const { deliverHostMcpServers, withOrcaMcpSource } = await import('./session-host-mcp-delivery')
  expect(SIGN_IN_NEEDED).toBe('Sign in to this app in APIMes Studio to use it.')
  const tools = await SessionMcpTools.for(
    { grant: async () => ({ origin: 'http://127.0.0.1:1', token: 'token' }) },
    { bot: null, agent: 'codex' },
    {
      host: {
        folder: 'host',
        servers: [
          {
            name: 'calendar',
            url: 'https://calendar.example/mcp',
            transport: 'http',
            credential: 'key'
          }
        ]
      }
    }
  )
  await deliverHostMcpServers('chat', 'codex', tools, async () => [])
  expect(
    withOrcaMcpSource('chat', {
      status: 'ok',
      servers: [
        {
          name: 'calendar',
          status: 'failed',
          source: null,
          toolCount: null,
          error: `RPC: ${SIGN_IN_NEEDED} (-32001)`,
          canSignIn: true,
          canReconnect: false,
          canToggle: false
        }
      ]
    })
  ).toMatchObject({ servers: [{ status: 'needs-auth', error: null, canSignIn: false }] })
})
