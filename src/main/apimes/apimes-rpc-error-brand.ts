// APIMes fork layer (docs/apimes/FORK.md): runtime RPC errors reach the phone, web and CLI clients, which
// show their message as is; upstream's message names "Orca".
import { applyApimesBrand } from '../../shared/branding/apimes-brand'

export function brandRpcError<T extends { message: string }>(error: T): T {
  const message = applyApimesBrand(error.message)
  return message === error.message ? error : { ...error, message }
}
