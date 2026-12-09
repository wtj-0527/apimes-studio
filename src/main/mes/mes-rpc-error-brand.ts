// Mes fork layer (docs/mes/FORK.md): runtime RPC errors reach the phone, web and CLI clients, which
// show their message as is; upstream's message names "Orca".
import { applyMesBrand } from '../../shared/branding/mes-brand'

export function brandRpcError<T extends { message: string }>(error: T): T {
  const message = applyMesBrand(error.message)
  return message === error.message ? error : { ...error, message }
}
