// APIMes fork layer (docs/apimes/FORK.md): what this computer is called on APIMes 「我的设备」, sent with its
// sign-ins so one computer is one card there. The machine id is the salted hash device sign-in sends.
import { hostname } from 'node:os'
import { currentDeviceOs } from './apimes-device-os'
import { apimesMachineId } from './apimes-machine-id'

export type ApimesDeviceLabel = { name: string; os: string; machineId?: string }

let known: ApimesDeviceLabel | undefined
let reading: Promise<ApimesDeviceLabel> | null = null

async function read(): Promise<ApimesDeviceLabel> {
  const [os, machineId] = await Promise.all([
    currentDeviceOs().catch(() => ''),
    apimesMachineId().catch(() => null)
  ])
  const label = { name: hostname().slice(0, 64), os, ...(machineId ? { machineId } : {}) }
  // A busy computer may not answer in time; ask it again then.
  known = machineId ? label : undefined
  return label
}

export async function apimesDeviceLabel(): Promise<ApimesDeviceLabel> {
  if (known) {
    return known
  }
  reading ??= read().finally(() => {
    reading = null
  })
  return reading
}

/** What was read so far, for a request that must not wait; the first call starts reading. */
export function knownApimesDeviceLabel(): ApimesDeviceLabel | undefined {
  if (!known) {
    void apimesDeviceLabel()
  }
  return known
}
