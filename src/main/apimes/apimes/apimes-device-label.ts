// APIMes fork layer (docs/apimes/FORK.md): what this computer is called on APIMes 「我的设备」, sent with its
// sign-ins so one computer is one card there. The machine id is the salted hash device sign-in sends.
import { hostname } from 'node:os'
import { currentDeviceOs } from './apimes-device-os'
import { apimesMachineId } from './apimes-machine-id'

export type ApimesDeviceLabel = { name: string; os: string; machineId?: string }

let system: Promise<Omit<ApimesDeviceLabel, 'name'>> | null = null

export async function apimesDeviceLabel(): Promise<ApimesDeviceLabel> {
  system ??= Promise.all([
    currentDeviceOs().catch(() => ''),
    apimesMachineId().catch(() => null)
  ]).then(([os, machineId]) => ({ os, ...(machineId ? { machineId } : {}) }))
  return { name: hostname().slice(0, 64), ...(await system) }
}
