import type { AESEncryptionKey } from 'expo-crypto'
import * as z from 'zod'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { recordIndexedFile, type RootIndex } from './device-store-eviction'
import {
  deviceStoreRows,
  DRAFT_KEY_INDEX,
  readDeviceStoreRow,
  writeDeviceStoreRow,
  type DeviceStoreRoots
} from './device-store-files'
import { sealDeviceStoreValue } from './device-store-seal'
import { decodeDeviceStoreValue, encodeDeviceStoreValue } from './device-store-value-codec'

const indexSchema = z.object({
  keys: z.array(z.string()),
  moving: z.record(z.string(), z.string())
})

type Held = {
  readonly keys: ReadonlySet<string>
  /** Drafts on their way to another host, until both steps of that are done. */
  readonly moving: ReadonlyMap<string, string>
}

/** The keys of each host's drafts, which the disk shows only as hashes. A key may be listed without its
 *  draft, and a draft missing here is still there: nothing is deleted by it. */
export function createDraftKeyIndex(
  fs: GenerationFileSystem,
  roots: DeviceStoreRoots,
  files: RootIndex
) {
  const held = new Map<string, Held>()
  const rowsOf = (hostId: string, keys: readonly string[]) =>
    deviceStoreRows(roots, hostId, 'draft', keys)

  /** Rejects while it can't be read, so it is never replaced by a shorter one. */
  async function load(cryptoKey: AESEncryptionKey, hostId: string): Promise<Held> {
    const known = held.get(hostId)
    if (known) {
      return known
    }
    const read = await readDeviceStoreRow(fs, cryptoKey, rowsOf(hostId, [DRAFT_KEY_INDEX])[0]!)
    const stored = indexSchema.safeParse(read && decodeDeviceStoreValue(read.value)).data
    const loaded = {
      keys: new Set(stored?.keys),
      moving: new Map(Object.entries(stored?.moving ?? {}))
    }
    held.set(hostId, loaded)
    return loaded
  }

  async function save(cryptoKey: AESEncryptionKey, hostId: string, next: Held): Promise<void> {
    const row = rowsOf(hostId, [DRAFT_KEY_INDEX])[0]!
    const value = encodeDeviceStoreValue({
      keys: [...next.keys],
      moving: Object.fromEntries(next.moving)
    })
    const sealed = await sealDeviceStoreValue(cryptoKey, row, value)
    await writeDeviceStoreRow(fs, row, sealed)
    recordIndexedFile(files, row.uri, sealed.byteLength, Date.now())
    held.set(hostId, next)
  }

  /** Without what is gone, once every file is counted. */
  function stillThere(hostId: string, keys: ReadonlySet<string>): string[] {
    const listed = [...keys]
    return files.seeded && files.complete
      ? rowsOf(hostId, listed).flatMap(({ key, uri }) => (files.entries.has(uri) ? key : []))
      : listed
  }

  return {
    load,
    async add(cryptoKey: AESEncryptionKey, hostId: string, keys: readonly string[]): Promise<void> {
      const now = await load(cryptoKey, hostId)
      if (keys.some((key) => !now.keys.has(key))) {
        const all = new Set([...stillThere(hostId, now.keys), ...keys])
        await save(cryptoKey, hostId, { ...now, keys: all })
      }
    },
    /** `to`: the host a draft is moved to; null once it is no longer on its way. */
    async setMoving(
      cryptoKey: AESEncryptionKey,
      hostId: string,
      key: string,
      to: string | null
    ): Promise<void> {
      const now = await load(cryptoKey, hostId)
      const moving = new Map(now.moving)
      void (to === null ? moving.delete(key) : moving.set(key, to))
      await save(cryptoKey, hostId, { ...now, moving })
    },
    forget: (hostId: string) => held.delete(hostId),
    forgetAll: () => held.clear()
  }
}

export type DraftKeyIndex = ReturnType<typeof createDraftKeyIndex>
