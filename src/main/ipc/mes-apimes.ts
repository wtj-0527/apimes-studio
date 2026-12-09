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
  'mesApimes:getUsage',
  'mesApimes:setUnifiedSeat',
  'mesApimes:listAnnouncements',
  'mesApimes:markAnnouncementRead',
  'mesApimes:getUpdateRequired'
] as const

const OrderNo = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))

const Text = lazyZodSchema(() => z.string().trim().min(1).max(4096))

export function registerMesApimesHandlers(store: Store): void {
  registerLazyIpcHandleGroup(MES_APIMES_IPC_CHANNELS, async (lazy) => {
    const service = await import('../mes/apimes/apimes-service')
    const cloud = await import('../mes/apimes/apimes-cloud-account')
    const { mainProcessState } = await import('../startup/main-process-state')
    // The APIMes sign-in also signs in the cloud account (sharing, phone relay).
    const linkCloud = (force: boolean): void => {
      void cloud.linkApimesCloudAccount(
        mainProcessState.core.orcaAccount,
        cloud.currentApimesKey(store),
        { force }
      )
    }
    lazy.handle('mesApimes:getStatus', () => {
      const status = service.apimesStatus(store.getSettings())
      if (status.connected) {
        linkCloud(false)
      }
      return status
    })
    lazy.handle('mesApimes:startDeviceLogin', () => service.startApimesDeviceLogin())
    lazy.handle('mesApimes:pollDeviceLogin', async (_event, deviceCode: unknown) => {
      const poll = await service.pollApimesDeviceLogin(store, Text.parse(deviceCode))
      if (poll.state === 'approved') {
        linkCloud(true)
        // The user approved in the browser; bring them back to APIMes Studio.
        const { focusExistingWindow } = await import('../startup/main-window/main-window-actions')
        focusExistingWindow()
      }
      return poll
    })
    lazy.handle('mesApimes:connectKey', async (_event, apiKey: unknown) => {
      const status = await service.connectApimesWithKey(store, Text.parse(apiKey))
      linkCloud(true)
      return status
    })
    lazy.handle('mesApimes:disconnect', async () => {
      await cloud.unlinkApimesCloudAccount(mainProcessState.core.orcaAccount)
      return service.signOutApimes(store)
    })
    lazy.handle('mesApimes:getUsage', () => service.readApimesUsage(store))
    lazy.handle('mesApimes:setUnifiedSeat', async (_event, orderNo: unknown, enabled: unknown) => {
      const seats = await import('../mes/apimes/apimes-unified-seat')
      return seats.setApimesUnifiedSeat(
        { key: () => cloud.currentApimesKey(store), fetch: seats.netUnifiedSeatFetch },
        OrderNo.parse(orderNo),
        z.boolean().parse(enabled)
      )
    })
    lazy.handle('mesApimes:listAnnouncements', async () => {
      const announcements = await import('../mes/apimes/apimes-announcements')
      return announcements.listApimesAnnouncements(announcements.appApimesAnnouncementsDeps())
    })
    lazy.handle('mesApimes:markAnnouncementRead', async (_event, id: unknown) => {
      const announcements = await import('../mes/apimes/apimes-announcements')
      return announcements.markApimesAnnouncementRead(
        announcements.appApimesAnnouncementsDeps(),
        z.number().int().positive().parse(id)
      )
    })
    lazy.handle('mesApimes:getUpdateRequired', async () => {
      const state = await import('../mes/apimes/apimes-update-required-state')
      return state.currentUpdateRequired()
    })
  })
}
