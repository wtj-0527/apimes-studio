import type { AESEncryptionKey } from 'expo-crypto'
import { joinUri } from '../mobile-web-shell/generations/generation-cache-uri'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import {
  ASIDE_SUFFIX,
  DRAFT_TMP_SUFFIX,
  hostDirectoryUri,
  KEYED_DRAFT_SUFFIX,
  type DeviceStoreRoots,
  type DeviceStoreRow,
  UNREADABLE
} from './device-store-files'
import { openDraftFile } from './draft-file-seal'

export type DraftKeys = {
  readonly keys: readonly string[]
  /** Some file couldn't be read now, so its draft may be missing. */
  readonly hasFailed: boolean
  /** The files (`draftFileId`) that were read and don't open. */
  readonly unopened: readonly string[]
  /** Those that were set aside, as `<draftFileId>@<time>`. */
  readonly aside: readonly string[]
}

const FAILED = 'failed'

/** The keys of a host's drafts, as their own files name them. Files of older versions name none. */
export function createDraftKeyScan(fs: GenerationFileSystem, roots: DeviceStoreRoots) {
  // By file, for this launch; a file's key never changes, and one that is gone reads as empty.
  const known = new Map<string, Map<string, string>>()
  const keysOf = (hostId: string) => {
    const keys = known.get(hostId) ?? new Map<string, string>()
    known.set(hostId, keys)
    return keys
  }

  async function opened(
    cryptoKey: AESEncryptionKey,
    hostId: string,
    uri: string
  ): Promise<{ key: string } | null | typeof UNREADABLE> {
    let isThere = false
    const fileName = uri.slice(uri.lastIndexOf('/') + 1)
    // A write that was cut off may have left only the .tmp, or a torn one beside its target.
    for (const at of [uri, uri + DRAFT_TMP_SUFFIX]) {
      const bytes = await fs.readBytes(at)
      const draft = bytes && (await openDraftFile(cryptoKey, hostId, fileName, bytes))
      if (draft) {
        return draft
      }
      isThere ||= bytes !== null
    }
    return isThere ? UNREADABLE : null
  }

  return {
    note({ hostId, uri, key }: DeviceStoreRow): void {
      keysOf(hostId).set(uri, key)
    },
    /** Rejects only while it can't begin. `inTurn` runs one bucket at a time, so writes go on in between. */
    async scan(
      cryptoKey: AESEncryptionKey,
      hostId: string,
      inTurn: (bucket: () => Promise<void>) => Promise<void>
    ): Promise<DraftKeys> {
      const hostUri = hostDirectoryUri(roots, 'draft', hostId)
      const keys = new Set<string>()
      let hasFailed = false
      const unopened: string[] = []
      const aside: string[] = []
      const idOf = (name: string) => `${hostUri.slice(hostUri.lastIndexOf('/') + 1)}/${name}`
      for (const bucket of await fs.list(hostUri)) {
        await inTurn(async () => {
          const bucketUri = joinUri(hostUri, bucket.name)
          const files = await fs.listFiles(bucketUri).catch(() => null)
          hasFailed ||= !files
          for (const { name, modificationTime } of files ?? []) {
            if (name.endsWith(ASIDE_SUFFIX)) {
              aside.push(`${idOf(name.slice(0, name.indexOf('.')))}@${modificationTime}`)
            }
          }
          const names = (files ?? []).map(({ name }) =>
            name.endsWith(DRAFT_TMP_SUFFIX) ? name.slice(0, -DRAFT_TMP_SUFFIX.length) : name
          )
          for (const name of new Set(names.filter((one) => one.endsWith(KEYED_DRAFT_SUFFIX)))) {
            const uri = joinUri(bucketUri, name)
            const seen = keysOf(hostId).get(uri)
            const found =
              seen === undefined
                ? await opened(cryptoKey, hostId, uri).catch((): typeof FAILED => FAILED)
                : { key: seen }
            if (found === FAILED) {
              hasFailed = true
            } else if (found === UNREADABLE) {
              unopened.push(idOf(name.slice(0, -KEYED_DRAFT_SUFFIX.length)))
            } else if (found) {
              keysOf(hostId).set(uri, found.key)
              keys.add(found.key)
            }
          }
        })
      }
      return { keys: [...keys], hasFailed, unopened, aside }
    },
    forget: (hostId: string) => known.delete(hostId)
  }
}
