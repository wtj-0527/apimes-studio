import type { AESEncryptionKey } from 'expo-crypto'
import { joinUri } from '../mobile-web-shell/generations/generation-cache-uri'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import {
  DRAFT_TMP_SUFFIX,
  hostDirectoryUri,
  KEYED_DRAFT_SUFFIX,
  type DeviceStoreRoots,
  type DeviceStoreRow
} from './device-store-files'
import { openDraftFile } from './draft-file-seal'

/** The keys of a host's drafts, as their own files name them. Files of older versions name none. */
export function createDraftKeyScan(fs: GenerationFileSystem, roots: DeviceStoreRoots) {
  // By file, for this launch; a file's key never changes, and one that is gone reads as empty.
  const known = new Map<string, Map<string, string>>()
  const keysOf = (hostId: string) => {
    const keys = known.get(hostId) ?? new Map<string, string>()
    known.set(hostId, keys)
    return keys
  }

  async function keyOf(
    cryptoKey: AESEncryptionKey,
    hostId: string,
    uri: string
  ): Promise<string | null> {
    const fileName = uri.slice(uri.lastIndexOf('/') + 1)
    // A write that was cut off may have left only the .tmp, or a torn one beside its target.
    for (const at of [uri, uri + DRAFT_TMP_SUFFIX]) {
      const bytes = await fs.readBytes(at)
      const opened = bytes && (await openDraftFile(cryptoKey, hostId, fileName, bytes))
      if (opened) {
        return opened.key
      }
    }
    return null
  }

  return {
    note({ hostId, uri, key }: DeviceStoreRow): void {
      keysOf(hostId).set(uri, key)
    },
    /** Rejects while any can't be read. `inTurn` runs one bucket at a time, so writes go on in between. */
    async scan(
      cryptoKey: AESEncryptionKey,
      hostId: string,
      inTurn: (bucket: () => Promise<void>) => Promise<void>
    ): Promise<string[]> {
      const hostUri = hostDirectoryUri(roots, 'draft', hostId)
      const found = new Set<string>()
      for (const bucket of await fs.list(hostUri)) {
        await inTurn(async () => {
          const bucketUri = joinUri(hostUri, bucket.name)
          const names = (await fs.listFiles(bucketUri)).map(({ name }) =>
            name.endsWith(DRAFT_TMP_SUFFIX) ? name.slice(0, -DRAFT_TMP_SUFFIX.length) : name
          )
          for (const name of new Set(names.filter((one) => one.endsWith(KEYED_DRAFT_SUFFIX)))) {
            const uri = joinUri(bucketUri, name)
            const key = keysOf(hostId).get(uri) ?? (await keyOf(cryptoKey, hostId, uri))
            if (key !== null) {
              keysOf(hostId).set(uri, key)
              found.add(key)
            }
          }
        })
      }
      return [...found]
    },
    forget: (hostId: string) => known.delete(hostId)
  }
}
