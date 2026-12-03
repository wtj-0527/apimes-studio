// Mes fork layer: Settings > AI provider accounts > APIMes (see main/mes/apimes/apimes-service.ts).
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'
import type { Store } from '../persistence/loading-store/store'

export const MES_APIMES_IPC_CHANNELS = [
  'mesApimes:getStatus',
  'mesApimes:startDeviceLogin',
  'mesApimes:pollDeviceLogin',
  'mesApimes:connectKey',
  'mesApimes:disconnect',
  'mesApimes:getUsage'
] as const

const Text = lazyZodSchema(() => z.string().trim().min(1).max(4096))

export function registerMesApimesHandlers(store: Store): void {
  registerLazyIpcHandleGroup(MES_APIMES_IPC_CHANNELS, async (lazy) => {
    const service = await import('../mes/apimes/apimes-service')
    lazy.handle('mesApimes:getStatus', () => service.apimesStatus(store.getSettings()))
    lazy.handle('mesApimes:startDeviceLogin', () => service.startApimesDeviceLogin())
    lazy.handle('mesApimes:pollDeviceLogin', (_event, deviceCode: unknown) =>
      service.pollApimesDeviceLogin(store, Text.parse(deviceCode))
    )
    lazy.handle('mesApimes:connectKey', (_event, apiKey: unknown) =>
      service.connectApimesWithKey(store, Text.parse(apiKey))
    )
    lazy.handle('mesApimes:disconnect', () => service.disconnectApimes(store))
    lazy.handle('mesApimes:getUsage', () => service.readApimesUsage(store))
  })
}
