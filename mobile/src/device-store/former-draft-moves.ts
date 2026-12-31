import type { AESEncryptionKey } from 'expo-crypto'
import { staysUnderMergedHost } from '../drafts/merged-host-draft-keys'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { forgetIndexedFile, type RootIndex } from './device-store-eviction'
import {
  deviceStoreRows,
  readDeviceStoreRow,
  writeDeviceStoreRow,
  type DeviceStoreRoots,
  type DeviceStoreRow
} from './device-store-files'
import { sealDeviceStoreValue } from './device-store-seal'
import type { DraftKeyIndex } from './draft-key-index'

/** Moves a draft from a host that was merged into another, one at a time and recorded, so a move that is
 *  cut off is told from two drafts that say the same. */
export function createFormerDraftMoves(
  fs: GenerationFileSystem,
  roots: DeviceStoreRoots,
  files: RootIndex,
  draftKeys: DraftKeyIndex
) {
  const rowOf = (hostId: string, key: string) => deviceStoreRows(roots, hostId, 'draft', [key])[0]!
  const drop = async (row: DeviceStoreRow) => {
    await writeDeviceStoreRow(fs, row, null)
    forgetIndexedFile(files, row.uri)
  }

  /** Ends the moves from these hosts that were cut off. Must run before their drafts are edited where
   *  they went, or one that was cleared there would come back. */
  async function settle(cryptoKey: AESEncryptionKey, hostIds: readonly string[]): Promise<void> {
    for (const hostId of hostIds) {
      const { moving } = await draftKeys.load(cryptoKey, hostId)
      for (const [key, to] of moving) {
        // Some keys name their host too.
        const target = rowOf(to, key.replaceAll(hostId, to))
        if (await readDeviceStoreRow(fs, cryptoKey, target)) {
          await drop(rowOf(hostId, key))
        }
        await draftKeys.setMoving(cryptoKey, hostId, key, null)
      }
    }
  }

  /** The draft kept for this empty place under a former host, moved here. Those that stay are not. */
  async function take(
    cryptoKey: AESEncryptionKey,
    row: DeviceStoreRow,
    former: readonly string[]
  ): Promise<{ value: string; bytes: number } | null> {
    for (const hostId of staysUnderMergedHost(row.key) ? [] : former) {
      const old = rowOf(hostId, row.key.replaceAll(row.hostId, hostId))
      const found = await readDeviceStoreRow(fs, cryptoKey, old)
      if (found) {
        const sealed = await sealDeviceStoreValue(cryptoKey, row, found.value)
        await draftKeys.setMoving(cryptoKey, hostId, old.key, row.hostId)
        await writeDeviceStoreRow(fs, row, sealed)
        await drop(old)
        await draftKeys.setMoving(cryptoKey, hostId, old.key, null)
        return { value: found.value, bytes: sealed.byteLength }
      }
    }
    return null
  }

  return { settle, take }
}
