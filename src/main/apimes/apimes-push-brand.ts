// APIMes fork layer (docs/apimes/FORK.md): the desktop writes push copy that names "Orca" (the redacted
// alert, badge and dismiss carriers); the phone shows a push's title and body as is, so APIMes
// Studio rewrites them where they leave for the push gateway (push-gateway-client.ts).
import { applyApimesBrand } from '../../shared/branding/apimes-brand'

export function brandPushNotification<T extends { title: string; body: string }>(
  notification: T
): T {
  const title = applyApimesBrand(notification.title)
  const body = applyApimesBrand(notification.body)
  return title === notification.title && body === notification.body
    ? notification
    : { ...notification, title, body }
}
