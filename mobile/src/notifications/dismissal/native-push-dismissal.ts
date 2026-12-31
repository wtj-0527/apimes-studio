import type { AppPushPayload } from '../payload-identity/push-payload'

export type NativeDismissal = {
  rememberAll(payloads: readonly AppPushPayload[]): Promise<void>
  wasDismissed(payload: AppPushPayload & { redactedNotificationId: string }): Promise<boolean>
}
// Android and web use JavaScript storage; iOS requires the native ledger.
export const nativePushDismissal: NativeDismissal | null = null
