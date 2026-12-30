import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sealComputerCode } from '../../../../src/shared/bots/sharing/bot-team-share-seal'
import { MOBILE_PAIRED_E2EE_PRIMITIVES as primitives } from '../../transport/encryption/mobile-paired-e2ee-primitives'
import { askForCode, type KeptAsk } from './computers-service'

// Each new request is another question on the computer, so one tap's request has to outlive its wait.

vi.mock('react-native', () => ({ Platform: { OS: 'ios', constants: {} } }))
vi.mock('expo-constants', () => ({ default: { deviceName: 'Alex’s phone' } }))
vi.mock('expo-crypto', () => ({
  getRandomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
  getRandomValues: (array: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(array)
}))

const keys = primitives.generateKeyPair()
const phoneKey = {
  publicKeyB64: primitives.encodeBase64(keys.publicKey),
  secretKeyB64: primitives.encodeBase64(keys.secretKey)
}
const PUBLIC_KEY = primitives.encodeBase64(new Uint8Array(32).fill(1))

const service = {
  asked: 0,
  wait: (_requestId: string): Response => new Response(null, { status: 500 })
}

const waiting = () => Response.json({ v: 1, state: 'waiting' })
function allowed(requestId: string): Response {
  const offer = {
    v: 2,
    endpoint: 'ws://127.0.0.1:1',
    deviceToken: 'device-token',
    publicKeyB64: PUBLIC_KEY
  }
  const code = {
    v: 1 as const,
    requestId,
    pairingUrl: `orca://pair?code=${btoa(JSON.stringify(offer))}`
  }
  const sealedCode = sealComputerCode(primitives, { sealKey: phoneKey.publicKeyB64, code })
  return Response.json({ v: 1, state: 'opened', sealedCode })
}

function phone() {
  const kept: { ask: KeptAsk | null } = { ask: null }
  const digits: string[] = []
  const token = { status: 'ok' as const, userId: 'usr_alex', accessToken: 'access', phoneKey }
  const tap = (signal = new AbortController().signal) =>
    askForCode(
      'https://computers.example.com',
      { freshToken: async () => token },
      'studio',
      signal,
      (shown) => void digits.push(shown),
      kept
    )
  const tapAndLeave = () => {
    const leave = new AbortController()
    service.wait = () => (leave.abort(), waiting())
    return tap(leave.signal)
  }
  return { tap, tapAndLeave, digits }
}

beforeEach(() => {
  service.asked = 0
  vi.stubGlobal('__DEV__', true)
  vi.stubGlobal('fetch', async (url: string) => {
    const path = new URL(url).pathname
    if (path.endsWith('/open')) {
      service.asked += 1
      return Response.json({ requestId: `request-${service.asked}`, serverNow: 1 }, { status: 202 })
    }
    return service.wait(path.split('/').at(-1)!)
  })
})
afterEach(() => void vi.unstubAllGlobals())

it('shows the same digits for a tap after the wait was left, and asks the computer once', async () => {
  const { tap, tapAndLeave, digits } = phone()
  expect(await tapAndLeave()).toBe('cancelled')
  service.wait = allowed
  expect(await tap()).toMatchObject({ publicKeyB64: PUBLIC_KEY })
  expect(service.asked).toBe(1)
  expect(digits).toEqual([digits[0], digits[0]])
})

it('waits on after the network dropped or the service failed for a moment', async () => {
  const { tap } = phone()
  const drops: (() => Response)[] = [
    () => {
      throw new TypeError('Network request failed')
    },
    () => new Response(null, { status: 502 })
  ]
  service.wait = (requestId) => drops.shift()?.() ?? allowed(requestId)
  expect(await tap()).toMatchObject({ publicKeyB64: PUBLIC_KEY })
  expect(service.asked).toBe(1)
})

it.each(['confirm_timeout', 'expired'])(
  'asks the computer anew at the next tap when an earlier request ended undecided: %s',
  async (reason) => {
    const { tap, tapAndLeave } = phone()
    await tapAndLeave()
    service.wait = (requestId) =>
      requestId === 'request-1'
        ? Response.json({ v: 1, state: 'refused', reason })
        : allowed(requestId)
    expect(await tap()).toMatchObject({ publicKeyB64: PUBLIC_KEY })
    expect(service.asked).toBe(2)
  }
)

it('says that an earlier request was declined, and asks nobody again', async () => {
  const { tap, tapAndLeave } = phone()
  await tapAndLeave()
  service.wait = () => Response.json({ v: 1, state: 'refused', reason: 'confirm_declined' })
  expect(await tap()).toBe('declined')
  expect(service.asked).toBe(1)
})

it('asks afresh once the request was declined or is gone', async () => {
  const { tap, tapAndLeave } = phone()
  service.wait = () => Response.json({ v: 1, state: 'refused', reason: 'confirm_declined' })
  expect(await tap()).toBe('declined')
  await tapAndLeave()
  expect(service.asked).toBe(2)
  service.wait = (requestId) =>
    requestId === 'request-2'
      ? Response.json({ error: 'unknown_request' }, { status: 404 })
      : allowed(requestId)
  expect(await tap()).toMatchObject({ publicKeyB64: PUBLIC_KEY })
  expect(service.asked).toBe(3)
})
