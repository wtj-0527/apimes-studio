import { AESSealedData, aesDecryptAsync, aesEncryptAsync, type AESEncryptionKey } from 'expo-crypto'
import { strFromU8 } from 'fflate'
import * as z from 'zod'
import { decodeBase64Bytes, encodeBase64Bytes } from '../transport/encryption/base64-byte-codec'

/** Where a draft belongs, sealed in front of its value: the disk shows its key only as a hash. */
export type DraftPlace = {
  readonly key: string
  /** The former host it was moved here from, whose copy is only to be deleted. */
  readonly from?: string
}

const placeSchema = z.object({ key: z.string(), from: z.string().optional() })
const encoder = new TextEncoder()
const FORMAT = 1

// Not the key, unlike other rows: a scan has only the file's name, which is the key's hash.
const additionalData = (hostId: string, fileName: string): Uint8Array =>
  encoder.encode(`${hostId}\0draft\0${fileName}`)

/** In groups of three bytes, so that it and a base64 value join without decoding the value. */
function encodePlace(place: DraftPlace): string {
  const json = encoder.encode(JSON.stringify(place))
  const groups = Math.ceil(json.byteLength / 3)
  const bytes = new Uint8Array(3 + groups * 3).fill(0x20)
  bytes.set([FORMAT, groups >> 8, groups & 0xff])
  bytes.set(json, 3)
  return encodeBase64Bytes(bytes)
}

export async function sealDraftFile(
  cryptoKey: AESEncryptionKey,
  hostId: string,
  fileName: string,
  place: DraftPlace,
  value: string
): Promise<Uint8Array> {
  const sealed = await aesEncryptAsync(encodePlace(place) + value, cryptoKey, {
    additionalData: additionalData(hostId, fileName)
  })
  return sealed.combined()
}

/** Null for a torn, tampered or moved file. */
export async function openDraftFile(
  cryptoKey: AESEncryptionKey,
  hostId: string,
  fileName: string,
  bytes: Uint8Array
): Promise<(DraftPlace & { value: string }) | null> {
  try {
    const opened = await aesDecryptAsync(AESSealedData.fromCombined(bytes), cryptoKey, {
      output: 'base64',
      additionalData: additionalData(hostId, fileName)
    })
    const [format, high, low] = decodeBase64Bytes(opened.slice(0, 4))
    if (format !== FORMAT) {
      return null
    }
    const end = 4 + (high! * 256 + low!) * 4
    const json = strFromU8(decodeBase64Bytes(opened.slice(4, end)))
    return { ...placeSchema.parse(JSON.parse(json)), value: opened.slice(end) }
  } catch {
    return null
  }
}
