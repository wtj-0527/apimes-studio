// APIMes: a phone signed in to this account opens a computer for the first time only once a person
// at that computer allows it. Both screens show the same two digits.
import { sha256 } from '@noble/hashes/sha256'
import type { ComputerRefusal } from '../connector-computer-contract'

/** Refusals this adds; an older phone shows one it doesn't know as failed. */
export const PHONE_CONFIRM_REFUSALS = [
  'confirm_declined',
  'confirm_timeout',
  'phones_full',
  'phone_access_off'
] as const
export type PhoneConfirmRefusal = (typeof PHONE_CONFIRM_REFUSALS)[number]
export type PhoneOpenRefusal = ComputerRefusal | PhoneConfirmRefusal

const LABEL = 'apimes-studio phone confirm v1'

/** From the phone's own key and this request, so the cloud between the two can't pick them. */
export function phoneConfirmDigits(phoneKey: string, requestId: string): string {
  // Neither holds a newline: base64, and the contract's id characters. TextEncoder: both sides have it.
  const hash = sha256(new TextEncoder().encode([LABEL, phoneKey, requestId].join('\n')))
  const number = ((hash[0]! << 24) | (hash[1]! << 16) | (hash[2]! << 8) | hash[3]!) >>> 0
  return String(number % 100).padStart(2, '0')
}

/** One phone waiting for a person to allow it. */
export type PhoneApproval = {
  requestId: string
  /** Null when the phone sent no name. */
  phoneName: string | null
  digits: string
}
