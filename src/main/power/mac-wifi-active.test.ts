import { EventEmitter } from 'node:events'
import { expect, it } from 'vitest'
import { MacWifiActive, wifiDevices, wifiTarget } from './mac-wifi-active'

it('binds only to an on-link Wi-Fi router as the default route changes', () => {
  const devices = wifiDevices(
    'Hardware Port: Ethernet\nDevice: en0\n\nHardware Port: Wi-Fi\nDevice: en1\n'
  )
  const target = (device: string, gateway: string) =>
    wifiTarget(`    gateway: ${gateway}\n  interface: ${device}\n`, devices, {
      en1: [
        {
          family: 'IPv4',
          address: '192.0.2.7',
          netmask: '255.255.255.0',
          internal: false,
          mac: '',
          cidr: '192.0.2.7/24'
        }
      ]
    })
  expect(target('en1', '192.0.2.1')).toEqual(['-b', 'en1', '-S', '192.0.2.7', '192.0.2.1'])
  expect(target('en0', '192.0.2.1')).toBeUndefined()
  expect(target('en1', '198.51.100.1')).toBeUndefined()
  expect(target('en1', '192.0.2.255')).toBeUndefined()
  expect(target('en1', 'link#4')).toBeUndefined()
  expect(target('en1', '192.0.2.2')).toEqual(['-b', 'en1', '-S', '192.0.2.7', '192.0.2.2'])
})

it('cancels in-flight batches and ignores late completion across sleep, battery, disable and quit', async () => {
  let battery = false
  const power = Object.assign(new EventEmitter(), {
    isOnBatteryPower: () => battery
  })
  const batches: AbortSignal[] = []
  const pending = Promise.withResolvers<boolean>()
  const service = new MacWifiActive(
    power,
    () => {},
    (_devices, signal) => {
      batches.push(signal)
      return batches.length === 1 ? pending.promise : new Promise(() => {})
    }
  )
  service.setDevices(['en1'])
  expect(batches).toHaveLength(0)
  service.setEnabled(true)
  power.emit('suspend')
  expect(batches[0].aborted).toBe(true)
  power.emit('resume')
  pending.resolve(true)
  await pending.promise
  expect(batches).toHaveLength(2)
  battery = true
  power.emit('on-battery')
  expect(service.status).toBe('battery')
  expect(batches[1].aborted).toBe(true)
  power.emit('resume')
  expect(batches).toHaveLength(2)
  battery = false
  power.emit('on-ac')
  service.setEnabled(false)
  expect(batches[2].aborted).toBe(true)
  service.setEnabled(true)
  service.dispose()
  expect(batches[3].aborted).toBe(true)
  power.emit('resume')
  expect(batches).toHaveLength(4)
  expect(power.eventNames()).toEqual([])
})

it('backs off failed batches and cancels the pending retry on disable', async () => {
  const power = Object.assign(new EventEmitter(), {
    isOnBatteryPower: () => false
  })
  const delays: number[] = []
  const waiting = Promise.withResolvers<AbortSignal>()
  const service = new MacWifiActive(
    power,
    () => {},
    async () => {
      throw new Error('no replies')
    },
    async (ms, signal) => {
      delays.push(ms)
      if (delays.length === 5) {
        waiting.resolve(signal)
        await new Promise((resolve) => signal.addEventListener('abort', resolve))
      }
    }
  )
  service.setDevices(['en1'])
  service.setEnabled(true)
  const retry = await waiting.promise
  service.setEnabled(false)
  expect(retry.aborted).toBe(true)
  service.dispose()
  expect(delays).toEqual([10000, 20000, 40000, 60000, 60000])
})
