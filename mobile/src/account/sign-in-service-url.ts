// APIMes fork layer: phones sign in with their APIMes account. The service itself says whether it takes
// phone sign-ins (sign-in-service.ts `readClient`); until it does, the app is as it was before sign-in.
import { cleanCloudServiceOrigin } from '../../../src/shared/network/cloud-service-url'
import { hostOs } from '../platform/host-os'

const ACCOUNT_SERVICE = 'https://cloud.apimes.com'
const COMPUTERS_SERVICE = 'https://connector.apimes.com'

const developing = typeof __DEV__ !== 'undefined' && __DEV__
// A page served by a computer already belongs to that computer, and must not ask for an account.
const native = hostOs() !== 'web'

const service = (production: string, override: string | undefined): string | null => {
  const chosen = developing ? cleanCloudServiceOrigin(override, true) : null
  return native ? (chosen ?? production) : null
}

/** The app's own switch for signing in. Null is off, where nothing is asked, read or stored. */
export const signInServiceUrl = service(
  ACCOUNT_SERVICE,
  process.env.EXPO_PUBLIC_APIMES_ACCOUNT_SERVICE
)

/** Where a signed-in phone finds its computers; null is off, as is a null `signInServiceUrl`. */
export const computersServiceUrl = service(
  COMPUTERS_SERVICE,
  process.env.EXPO_PUBLIC_APIMES_COMPUTERS_SERVICE
)
