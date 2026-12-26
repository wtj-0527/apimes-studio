import { setTimeout as delay } from 'node:timers/promises'
import { DesktopAuthorization } from '../../../src/main/apimes/desktop-remote/desktop-authorization.ts'
export function authorization(side: 'host' | 'device', route: () => string, fail: () => void) {
  return new DesktopAuthorization(
    {
      enabled: () => true,
      async request(action, body, operationId) {
        const serverNow = Date.now()
        if (action === 'watch') {
          await delay(10000)
          return { serverNow, changed: false }
        }
        return {
          ...body,
          side,
          operationId,
          serverNow,
          expiresAt: serverNow + 30000,
          planExpiresAt: serverNow + 300000,
          offlineUntil: serverNow + 300000
        }
      }
    },
    'fixture',
    'fixture',
    side,
    route,
    fail
  )
}
