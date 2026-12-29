// Guards the official-app check: only a device the owner's desktop declared may skip it.
import { expect, it } from 'vitest'
import { relayFixture } from './relay-host.test-support.js'

async function fixture(env: Record<string, string> = { APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED: 'true' }) {
  const { host, sign } = await relayFixture(env)
  return {
    sign,
    host: (capabilities: string, claims: object = { shareDevices: true }) => host(capabilities, claims)
  }
}

it('lets in a declared computer without the app check, and nothing else', async () => {
  const { host } = await fixture()
  const { control, ask, connect } = await host('share-devices-v1')
  expect(await control.next('share-device-offer')).toEqual({ type: 'share-device-offer', v: 1 })
  const declared = await ask('share-device-declare', 'share-device-declared', 'mate-pc', { v: 1 })
  expect(declared).toEqual({ type: 'share-device-declared', v: 1, reqId: 'r1' })
  expect(await connect('mate-pc')).toBe('admitted')

  const refused = await connect('phone-1')
  expect(refused).toMatch(/attest/i)
  // A declared device that names itself a phone still needs the official app.
  await ask('share-device-declare', 'share-device-declared', 'mate-phone', { v: 1 })
  expect(await connect('mate-phone', { 'x-apimes-phone-install': 'i'.repeat(32) })).toBe(refused)
  // Declaring one device says nothing about another.
  expect(await connect('phone-2')).toBe(refused)
})

it('offers nothing to a desktop that does not know share devices', async () => {
  const { host } = await fixture()
  const { control, ask } = await host('pending-conn-details')
  await ask('invite-create', 'invite-created', 'phone-1')
  expect(control.frames).toEqual([])
})

it('takes share devices only while the relay and the account have them on', async () => {
  const refusal = async (at: Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['host']>>) =>
    (await at.ask('share-device-declare', 'control-error', 'mate-pc', { v: 1 })).code
  const off = await (await fixture({})).host('share-devices-v1')
  expect(await refusal(off)).toBe('share_devices_unavailable')
  expect(off.control.frames).toEqual([])
  const { host, sign } = await fixture()
  const other = await host('share-devices-v1', {})
  expect(await refusal(other)).toBe('share_devices_unavailable')
  expect(other.control.frames).toEqual([])
  other.control.ws.terminate()
  // Turned off for the account while connected: the renewed token no longer says so.
  const on = await host('share-devices-v1')
  await on.control.next('share-device-offer')
  await on.ask('share-device-declare', 'share-device-declared', 'mate-pc', { v: 1 })
  on.control.send({ type: 'auth-refresh', relayJwt: await sign({}) })
  const declare = { type: 'share-device-declare', v: 1, reqId: 'late', relayDeviceId: 'mate-pc' }
  const refused = () => {
    on.control.send(declare)
    return on.control.frames.find((frame) => frame.type === 'control-error')?.code
  }
  await expect.poll(refused).toBe('share_devices_unavailable')
})
