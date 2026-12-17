import { requireOptionalNativeModule } from 'expo-modules-core'
import type { AppPushPayload } from '../payload-identity/push-payload'
const presenter = requireOptionalNativeModule<{
  rememberAndroidDismissal?: (json: string) => Promise<void>
}>('ExpoNotificationPresenter')
export async function mirrorDismissal(payload: AppPushPayload) {
  await presenter?.rememberAndroidDismissal?.(JSON.stringify(payload))
}
