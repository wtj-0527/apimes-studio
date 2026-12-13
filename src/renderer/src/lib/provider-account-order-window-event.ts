import { hostWindowEvent } from './host-window-event'
import { orcaIdPrefix } from '../../../shared/branding/apimes-machine-names'

const accountOrderChanged = hostWindowEvent(`${orcaIdPrefix()}provider-account-order-changed`)

export const emitProviderAccountOrderChanged = accountOrderChanged.emit
export const onProviderAccountOrderChanged = accountOrderChanged.on
