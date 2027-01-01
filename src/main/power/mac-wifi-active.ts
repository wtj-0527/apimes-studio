import { runProcess } from '@orca/process-host'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'

type PowerSource = {
  isOnBatteryPower(): boolean
  on(event: 'suspend' | 'resume' | 'on-ac' | 'on-battery', listener: () => void): void
  off(event: 'suspend' | 'resume' | 'on-ac' | 'on-battery', listener: () => void): void
}

async function run(
  program: string,
  args: string[],
  timeoutMs: number,
  signal: AbortSignal
): Promise<string> {
  const result = await runProcess({ program, args, timeoutMs, signal })
  if (result.code !== 0 || result.timedOut) {
    throw new Error('Wi-Fi command failed')
  }
  return result.stdout
}

export function wifiDevices(ports: string): string[] {
  return Array.from(
    ports.matchAll(/^Hardware Port: (?:Wi-Fi|AirPort)\nDevice: (en\d+)$/gm),
    (m) => m[1]
  )
}

export function wifiTarget(
  route: string,
  devices: string[],
  interfaces = networkInterfaces()
): string[] | undefined {
  const device = /^\s*interface: (\S+)$/m.exec(route)?.[1]
  const gateway = /^\s*gateway: (\S+)$/m.exec(route)?.[1]
  if (!device || !devices.includes(device) || !gateway || !isIPv4(gateway)) {
    return
  }
  const octets = gateway.split('.').map(Number)
  if (octets[0] === 0 || octets[0] === 127 || octets[0] >= 224) {
    return
  }
  for (const ip of interfaces[device] ?? []) {
    if (ip.family !== 'IPv4' || ip.internal || ip.address === gateway) {
      continue
    }
    const local = ip.address.split('.').map(Number)
    const mask = ip.netmask.split('.').map(Number)
    if (!octets.every((v, i) => (v & mask[i]) === (local[i] & mask[i]))) {
      continue
    }
    if (
      octets.every((v, i) => (v | mask[i]) === 255) ||
      octets.every((v, i) => (v & mask[i]) === v)
    ) {
      continue
    }
    return ['-b', device, '-S', ip.address, gateway]
  }
  return undefined
}

async function pulse(devices: string[], signal: AbortSignal): Promise<boolean> {
  const stdout = await run('/sbin/route', ['-n', 'get', 'default'], 2000, signal)
  const target = wifiTarget(stdout, devices)
  if (!target || signal.aborted) {
    return false
  }
  // Bound each batch independently of Electron and re-read the default route between batches.
  await run(
    '/sbin/ping',
    ['-nq', '-m', '1', '-s', '0', '-i', '0.1', '-c', '50', '-t', '6', ...target],
    7000,
    signal
  )
  return true
}

export class MacWifiActive {
  private readonly detection = new AbortController()
  private controller?: AbortController
  private enabled = false
  private sleeping = false
  private disposed = false
  private devices: string[] = []
  private battery = false

  constructor(
    private power: PowerSource,
    private changed: () => void,
    private send = pulse,
    private wait = (ms: number, signal: AbortSignal) => delay(ms, undefined, { signal })
  ) {
    process.once('exit', this.stop)
    power.on('suspend', this.suspend)
    power.on('resume', this.resume)
    power.on('on-ac', this.refresh)
    power.on('on-battery', this.refresh)
  }

  async detect(): Promise<void> {
    try {
      const stdout = await run(
        '/usr/sbin/networksetup',
        ['-listallhardwareports'],
        5000,
        this.detection.signal
      )
      this.setDevices(wifiDevices(stdout))
    } catch {
      // No verified wireless interface.
    }
  }

  setDevices(devices: string[]): void {
    this.devices = devices
    this.refresh()
  }

  get status(): 'available' | 'battery' | undefined {
    if (!this.devices.length) {
      return undefined
    }
    return this.battery ? 'battery' : 'available'
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) {
      return
    }
    this.enabled = enabled
    this.refresh()
  }

  private suspend = (): void => {
    this.sleeping = true
    this.controller?.abort()
  }

  private resume = (): void => {
    this.sleeping = false
    this.refresh()
  }

  private refresh = (): void => {
    if (this.disposed) {
      return
    }
    this.controller?.abort()
    this.battery = this.power.isOnBatteryPower()
    this.changed()
    if (!this.enabled || this.sleeping || this.status !== 'available') {
      return
    }
    this.controller = new AbortController()
    void this.loop(this.controller.signal)
  }

  private async loop(signal: AbortSignal): Promise<void> {
    let backoff = 5000
    while (!signal.aborted) {
      try {
        const sent = await this.send(this.devices, signal)
        backoff = 5000
        if (sent) {
          continue
        }
      } catch {
        if (signal.aborted) {
          return
        }
        backoff = Math.min(60000, backoff * 2)
      }
      await this.wait(backoff, signal).catch(() => {})
    }
  }

  private stop = (): void => {
    this.disposed = true
    this.detection.abort()
    this.controller?.abort()
  }

  dispose(): void {
    this.stop()
    process.off('exit', this.stop)
    this.power.off('suspend', this.suspend)
    this.power.off('resume', this.resume)
    this.power.off('on-ac', this.refresh)
    this.power.off('on-battery', this.refresh)
  }
}
