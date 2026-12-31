// The hello says this machine takes share deliveries, and carries the key held messages are sealed to
// as soon as the RPC server has one, even when the connector said hello before it started (orca serve).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CONNECTOR_CLOUD_BOT_SHARES_FEATURE } from '../../shared/connector-cloud-features'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrcaRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { withTeamSharingOn } from '../bots/team-share/team-sharing-switch.test-fixture'
import { takesSharePhones } from './connector-share-phones'
import { connectorHello, connectorHelloSaid } from './connector-hello'
import { accountDisplayName } from './connector-token-mint'
import { fakeMachine } from './fake-connector-seam.test-fixture'
import { isRecord } from '../../shared/validation/record'

function helloOf(hostKey: (() => string | null) | null): Record<string, unknown> {
  const machine = fakeMachine(() => null)
  if (hostKey) {
    machine.shareSend = { hostKey, deliver: async () => ({ outcome: 'accepted' }) }
  }
  const { body } = connectorHello(machine, connectorHelloSaid(machine, null))
  return isRecord(body) ? body : {}
}

describe('the hello and held messages', () => {
  withTeamSharingOn()

  it('lists shares.phones only on a desktop where a phone can be let in and cut off', () => {
    const ready = {
      phoneAccess: { renew: vi.fn(), teammates: {}, phones: {} },
      botShareDevices: { getE2EEPublicKey: () => 'key' }
    }
    const lists = (parts: object, kind: 'desktop' | 'serve' = 'desktop') => {
      const machine = fakeMachine(() => null)
      machine.takesSharePhones = () =>
        takesSharePhones(
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: it reads only these two fields.
          {
            parts: { host: { ...ready, ...parts }, bots: { ...ready, ...parts } }
          } as unknown as OrcaRuntimeService,
          kind
        )
      const { body } = connectorHello(machine, connectorHelloSaid(machine, null))
      return JSON.stringify(body.features).includes('"shares.phones"')
    }
    expect(lists({})).toBe(true)
    expect(lists({}, 'serve')).toBe(false)
    expect(lists({ phoneAccess: null })).toBe(false)
    expect(lists({ botShareDevices: { getE2EEPublicKey: () => null } })).toBe(false)
    vi.stubEnv('APIMES_STUDIO_TEST_TEAM_SHARING', '0')
    expect(lists({})).toBe(false)
  })

  it('names an owner without a display name plainly, never by their email or a part of it', () => {
    const ownerNameOf = (cloud: { displayName?: string; email: string }) => {
      const machine = fakeMachine(() => null)
      machine.ownerName = () => accountDisplayName(cloud)
      return connectorHello(machine, connectorHelloSaid(machine, null)).body.ownerName
    }
    expect(ownerNameOf({ displayName: 'Ada Byron', email: 'ada@example.com' })).toBe('Ada Byron')
    expect(ownerNameOf({ email: 'ada@example.com' })).toBe('Owner')
    expect(ownerNameOf({ displayName: 'ada@example.com', email: 'ada@example.com' })).toBe('Owner')
  })

  it('lists bots.shares, and a hostKey only once the RPC server has started', async () => {
    const runtime = new OrcaRuntimeService()
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-hello-share-key-'))
    const server = new OrcaRuntimeRpcServer({
      runtime,
      userDataPath,
      enableWebSocket: true,
      wsPort: 0
    })
    let refreshes = 0
    runtime.parts.bots.onBotShareHostKeyReady(() => refreshes++)
    const hostKey = () => runtime.parts.host.botShareDevices?.getE2EEPublicKey() ?? null
    try {
      const before = helloOf(hostKey)
      expect(before.features).toContain(CONNECTOR_CLOUD_BOT_SHARES_FEATURE)
      expect(before).not.toHaveProperty('hostKey')
      await server.start()
      // The connector's hello-inputs listener fires, so it says hello again now, with the key.
      expect(refreshes).toBe(1)
      expect(helloOf(hostKey).hostKey).toBe(server.getE2EEPublicKey())
      expect(helloOf(null)).not.toHaveProperty('hostKey')
    } finally {
      await server.stop()
      rmSync(userDataPath, { recursive: true, force: true })
    }
  })
})
