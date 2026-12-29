import { bytesToHex } from '@noble/hashes/utils'
import {
  readPairingKeychainItem,
  writePairingKeychainItem
} from '../host-credentials/pairing-keychain'
import { appItem } from '../storage/app-storage-names'
import { randomBytes } from '../transport/encryption/e2ee'

// Outlives sign-outs. In the keychain, as a backup would carry other storage to a second phone.
const KEYCHAIN_KEY = appItem('phone-id')

let reading: Promise<string | undefined> | null = null

async function read(): Promise<string> {
  const kept = await readPairingKeychainItem(KEYCHAIN_KEY)
  if (kept && /^[0-9a-f]{64}$/.test(kept)) {
    return kept
  }
  const id = bytesToHex(randomBytes(32))
  await writePairingKeychainItem(KEYCHAIN_KEY, id)
  return id
}

/** A random name for this phone, so the account lists it once however often it signs in. */
export function phoneId(): Promise<string | undefined> {
  reading ??= read().catch(() => {
    reading = null
    return undefined
  })
  return reading
}
