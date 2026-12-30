import { Platform } from 'react-native'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import * as Notifications from 'expo-notifications'
import { z } from 'zod'
import {
  pushMissedSinceRead,
  type MobilePushDismissalRpcSender
} from '../dismissal/push-dismissal-operations'
import { dismissPresentedPushNotification } from '../dismissal/push-tray-dismissal'
import { getNotificationPermissionState } from '../delivery-policy/notification-permissions'
import { loadNotificationDeliveryPreferences } from '../delivery-policy/notification-delivery-preferences'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { deriveHostFingerprint } from '../payload-identity/push-host-fingerprint'
import { readAppPushPayload } from '../payload-identity/push-payload'
import { readNativeNotificationData } from '../payload-identity/native-notification-data'
import { mobilePushCopyInAppName } from '../../../../src/shared/notifications/mobile-push-app-copy'
import { runKeptTimers } from '../../transport/connection/background-keep-alive'
import { canPresentForegroundPush } from './push-receive'
import {
  ensureDesktopNotificationChannel,
  DESKTOP_NOTIFICATION_CHANNEL_ID
} from './desktop-notification-channel'

const ALERT_WINDOW_MS = 5_000

const delivery = z.object({
  receipt: z.string().uuid(),
  notification: z.object({
    kind: z.enum(['alert', 'dismiss']).optional(),
    notificationId: z.string().optional(),
    notificationEpoch: z.string().min(1),
    notificationSeq: z.number().int().nonnegative(),
    title: z.string(),
    body: z.string(),
    sound: z.boolean().optional(),
    source: z.string(),
    agentState: z.string().nullable(),
    worktreeId: z.string().optional(),
    paneKey: z.string().optional(),
    executionHost: z.string().optional()
  })
})
export async function receiveAndroidDelivery(
  input: unknown,
  client: MobilePushDismissalRpcSender,
  hostId: string,
  current: () => boolean
) {
  if (Platform.OS !== 'android') {
    return
  }
  const parsed = delivery.safeParse(input)
  if (!parsed.success) {
    return
  }
  // Showing the alert and confirming it to the computer both wait on timers.
  runKeptTimers(ALERT_WINDOW_MS)
  const { receipt, notification } = parsed.data
  const host = (await loadHostCatalog()).find((item) => item.id === hostId)
  const hostFingerprint = host && deriveHostFingerprint(host.publicKeyB64)
  if (!hostFingerprint || !current()) {
    return
  }
  const ack = (state: 'received' | 'presented' | 'suppressed') => {
    if (current()) {
      void pushMissedSinceRead
        .request(client, {
          lastSeenSeq: Number.MAX_SAFE_INTEGER,
          androidReceipt: { receipt, state }
        })
        .catch(() => {})
    }
  }
  const { notificationEpoch, notificationId, notificationSeq, title, body, ...rest } = notification
  const payload = {
    ...rest,
    agentState: rest.agentState ?? undefined,
    hostFingerprint,
    notificationEpoch,
    notificationId,
    notificationSeq
  }
  if (notification.kind === 'dismiss' && notificationId) {
    await dismissPresentedPushNotification(notificationId, hostFingerprint, payload)
    ack('suppressed')
    return
  }
  ack('received')
  if (
    !(await getNotificationPermissionState()).granted ||
    !(await canPresentForegroundPush(payload))
  ) {
    ack('suppressed')
    return
  }
  const identifier = bytesToHex(
    sha256(
      JSON.stringify([hostFingerprint, notificationId ?? [notificationEpoch, notificationSeq]])
    )
  )
  const preferences = await loadNotificationDeliveryPreferences()
  const sound = preferences.sound && notification.sound !== false
  const channelId = DESKTOP_NOTIFICATION_CHANNEL_ID + (sound ? '' : '-silent')
  await ensureDesktopNotificationChannel()
  if (!current()) {
    return
  }
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: {
      ...mobilePushCopyInAppName({ title, body }),
      sound: sound ? 'default' : false,
      data: { ...payload, kind: 'alert', channelId }
    },
    trigger: { channelId }
  })
  for (const delay of [0, 150, 500]) {
    if (!current()) {
      return
    }
    if (delay) {
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
    const shown = await Notifications.getPresentedNotificationsAsync()
    if (
      shown.some(({ request }) => {
        const data = readAppPushPayload(readNativeNotificationData(request))
        return (
          data?.hostFingerprint === hostFingerprint &&
          data.notificationEpoch === notificationEpoch &&
          data.notificationSeq === notificationSeq &&
          data.notificationId === notificationId
        )
      })
    ) {
      ack('presented')
      return
    }
  }
}
