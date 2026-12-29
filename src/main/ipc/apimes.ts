// APIMes fork layer: Settings > AI provider accounts > APIMes (see main/apimes/apimes/apimes-service.ts).
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'
import type { Store } from '../persistence/loading-store/store'

export const APIMES_IPC_CHANNELS = [
  'apimes:getStatus',
  'apimes:startDeviceLogin',
  'apimes:pollDeviceLogin',
  'apimes:connectKey',
  'apimes:disconnect',
  'apimes:getUsage',
  'apimes:setUnifiedSeat',
  'apimes:listAnnouncements',
  'apimes:markAnnouncementRead',
  'apimes:getUpdateRequired'
] as const

const OrderNo = lazyZodSchema(() => z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))

const Text = lazyZodSchema(() => z.string().trim().min(1).max(4096))

export function registerApimesHandlers(store: Store): void {
  registerLazyIpcHandleGroup(APIMES_IPC_CHANNELS, async (lazy) => {
    const service = await import('../apimes/apimes/apimes-service')
    const cloud = await import('../apimes/apimes/apimes-cloud-account')
    const { mainProcessState } = await import('../startup/main-process-state')
    // The APIMes sign-in also signs in the cloud account (sharing, phone relay).
    const linkCloud = (force: boolean): void => {
      void cloud.linkApimesCloudAccount(
        mainProcessState.core.orcaAccount,
        cloud.currentApimesKey(store),
        { force }
      )
    }
    lazy.handle('apimes:getStatus', () => {
      const status = service.apimesStatus(store.getSettings())
      if (status.connected) {
        linkCloud(false)
      }
      return status
    })
    lazy.handle('apimes:startDeviceLogin', () => service.startApimesDeviceLogin())
    lazy.handle('apimes:pollDeviceLogin', async (_event, deviceCode: unknown) => {
      const poll = await service.pollApimesDeviceLogin(store, Text.parse(deviceCode))
      if (poll.state === 'approved') {
        linkCloud(true)
        // The user approved in the browser; bring them back to APIMes Studio.
        const { focusExistingWindow } = await import('../startup/main-window/main-window-actions')
        focusExistingWindow()
      }
      return poll
    })
    lazy.handle('apimes:connectKey', async (_event, apiKey: unknown) => {
      const status = await service.connectApimesWithKey(store, Text.parse(apiKey))
      linkCloud(true)
      return status
    })
    lazy.handle('apimes:disconnect', async () => {
      const { orcaAccount } = mainProcessState.core
      await (orcaAccount ? orcaAccount.signOut() : service.takeApimesDeviceKey(store))
      return service.apimesStatus(store.getSettings())
    })
    lazy.handle('apimes:getUsage', () => service.readApimesUsage(store))
    lazy.handle('apimes:setUnifiedSeat', async (_event, orderNo: unknown, enabled: unknown) => {
      const seats = await import('../apimes/apimes/apimes-unified-seat')
      return seats.setApimesUnifiedSeat(
        { key: () => cloud.currentApimesKey(store), fetch: seats.netUnifiedSeatFetch },
        OrderNo.parse(orderNo),
        z.boolean().parse(enabled)
      )
    })
    lazy.handle('apimes:listAnnouncements', async () => {
      const announcements = await import('../apimes/apimes/apimes-announcements')
      return announcements.listApimesAnnouncements(announcements.appApimesAnnouncementsDeps())
    })
    lazy.handle('apimes:markAnnouncementRead', async (_event, id: unknown) => {
      const announcements = await import('../apimes/apimes/apimes-announcements')
      return announcements.markApimesAnnouncementRead(
        announcements.appApimesAnnouncementsDeps(),
        z.number().int().positive().parse(id)
      )
    })
    lazy.handle('apimes:getUpdateRequired', async () => {
      const state = await import('../apimes/apimes/apimes-update-required-state')
      return state.currentUpdateRequired()
    })
  })
}
