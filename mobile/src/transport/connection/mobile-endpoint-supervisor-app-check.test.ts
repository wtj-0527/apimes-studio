import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RelayOuterError } from '../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import { createAppAttestation } from '../../app-attestation/app-attestation'
import { currentAppToken, setAppTokenSource } from '../../app-attestation/app-token-source'
import {
  classifyHomeHostConnection,
  homeFleetDotState,
  homeHostDotState,
  projectHomeHostConnections
} from '../../home/home-host-connection-projection'
import type { ConnectionState } from './connection-state'
import { MobileEndpointSupervisor } from './mobile-endpoint-supervisor'
import {
  bundle,
  dependencies,
  FakeLogicalClient,
  FakeRelaySession,
  host,
  relay
} from './mobile-endpoint-supervisor-test-fakes'

vi.mock('../../host-credentials/pairing-keychain', () => ({
  deletePairingKeychainItem: vi.fn(),
  readPairingKeychainItem: vi.fn(),
  writePairingKeychainItem: vi.fn()
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

const refusal = new RelayOuterError(4429, true, 'app-attestation-required')
const supervisors: MobileEndpointSupervisor[] = []

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-27T12:42:00Z') }))
afterEach(() => {
  supervisors.splice(0).forEach((supervisor) => supervisor.stop())
  setAppTokenSource(null)
  vi.useRealTimers()
})

function appCheck(answer: () => Promise<Response> | Response) {
  let foreground = () => {}
  const check = createAppAttestation({
    native: { platform: 'ios', attest: async () => ({ keyId: 'key', attestation: 'proof' }) },
    appVersion: '0.0.76',
    now: Date.now,
    load: async () => null,
    save: async () => {},
    subscribeForeground: (listener) => {
      foreground = listener
      return () => {}
    },
    fetch: async (url) =>
      String(url).endsWith('/challenge') ? Response.json({ challenge: 'c' }) : answer()
  })
  setAppTokenSource(check)
  check.start()
  return { foreground: () => foreground() }
}

const granted = () =>
  Response.json({ token: 'app', expires_at: new Date(Date.now() + 86_400_000).toISOString() })

/** Two relay-only computers, and every dot Home showed for them. */
async function startHome() {
  const dials: (string | null)[] = []
  const seen = new Set<ConnectionState>()
  const labels = new Set<string>()
  const clients = ['studio', 'mini'].map((id) => ({
    id,
    logical: new FakeLogicalClient('reconnecting', 'lan')
  }))
  const read = () => {
    const dots = clients.map(({ id, logical }) => {
      const { state, verdict } = classifyHomeHostConnection(
        { ...host, id },
        {
          autoConnectHostIds: ['studio', 'mini'],
          hostAttempts: { [id]: logical.getReconnectAttempt() },
          hostLastConnected: { [id]: null },
          hostStates: { [id]: logical.getState() },
          hostConnections: projectHomeHostConnections([
            {
              hostId: id,
              path: logical.getActivePath(),
              pendingPath: logical.getPendingPath(),
              pairingRejected: logical.isPairingRejected(),
              relayHostReachability: logical.getRelayHostReachability()
            }
          ])
        },
        (_key, fallback) => fallback
      )
      labels.add(verdict.label)
      return homeHostDotState(state, verdict)
    })
    dots.forEach((dot) => seen.add(dot))
    seen.add(homeFleetDotState(dots))
    return homeFleetDotState(dots)
  }
  for (const { id, logical } of clients) {
    logical.onConnectionPathChange(read)
    logical.onStateChange(read)
    const supervisor = new MobileEndpointSupervisor(
      logical,
      id,
      relay,
      dependencies({
        readBundle: async () => ({ ...bundle, hostId: id }),
        lastGoodPathWasDirectHere: async () => false,
        openRelay: () => {
          dials.push(currentAppToken())
          return currentAppToken()
            ? new FakeRelaySession('connected')
            : new FakeRelaySession('disconnected', refusal)
        }
      })
    )
    supervisors.push(supervisor)
    void supervisor.start()
  }
  await vi.advanceTimersByTimeAsync(0)
  return { dials, seen, labels, read }
}

it('waits for the first app check instead of dialing into a refusal', async () => {
  const answer = Promise.withResolvers<Response>()
  appCheck(() => answer.promise)
  const home = await startHome()
  expect(home.read()).toBe('connecting')
  await vi.advanceTimersByTimeAsync(3_000)
  expect(home.dials).toEqual([])
  answer.resolve(granted())
  await vi.advanceTimersByTimeAsync(0)
  expect(home.read()).toBe('connected')
  expect(home.dials).toEqual(['app', 'app'])
  expect([...home.seen]).toEqual(['connecting', 'connected'])
})

it('shows no error while a failed first check recovers, and dials as soon as it does', async () => {
  let tries = 0
  appCheck(() => (++tries < 4 ? new Response(null, { status: 503 }) : granted()))
  const home = await startHome()
  await vi.advanceTimersByTimeAsync(21_999)
  expect(home.dials).toContain(null)
  expect(home.read()).toBe('connecting')
  await vi.advanceTimersByTimeAsync(1)
  expect(home.read()).toBe('connected')
  expect([...home.seen]).toEqual(['connecting', 'connected'])
})

it('reports a check that keeps failing for a minute, and starts over on foreground', async () => {
  const check = appCheck(() => new Response('{}'))
  const home = await startHome()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(home.seen).not.toContain('auth-failed')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(home.read()).toBe('auth-failed')
  expect(home.labels).toContain('App verification couldn’t finish. Try again shortly.')
  check.foreground()
  expect(home.read()).toBe('connecting')
})

it.each([
  [426, 'Update APIMes to use Relay'],
  [403, 'This phone failed the official app check. Please report the issue.']
])('reports a %i refusal at once', async (status, label) => {
  appCheck(() => Response.json({ error: 'refused' }, { status }))
  const home = await startHome()
  await vi.advanceTimersByTimeAsync(100)
  expect(home.read()).toBe('auth-failed')
  expect(home.labels).toContain(label)
})
