import type { AESEncryptionKey } from 'expo-crypto'
import { staysUnderMergedHost } from '../drafts/merged-host-draft-keys'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import {
  deviceStoreRows,
  findDraftAside,
  moveDraftAside,
  readDeviceStoreRow,
  sealDeviceStoreRow,
  UNREADABLE,
  writeDeviceStoreRow,
  type DeviceStoreRead,
  type DraftAside,
  type DeviceStoreRoots,
  type DeviceStoreRow
} from './device-store-files'

/** Moves a draft from a host that was merged into another. The moved one says where it came from, so a
 *  move that is cut off is told from two drafts that say the same. */
export function createFormerDraftMoves(
  fs: GenerationFileSystem,
  roots: DeviceStoreRoots,
  onDropped: (row: DeviceStoreRow, aside: DraftAside | null) => void
) {
  // Some keys name their host too.
  const rowUnder = (hostId: string, row: DeviceStoreRow) =>
    deviceStoreRows(roots, hostId, 'draft', [row.key.replaceAll(row.hostId, hostId)])[0]!

  /** Ends the move that brought this draft. Must run before it is edited, or one that was cleared would
   *  come back. */
  async function finish(
    cryptoKey: AESEncryptionKey,
    row: DeviceStoreRow,
    read: DeviceStoreRead
  ): Promise<void> {
    if (read.from !== undefined) {
      const old = rowUnder(read.from, row)
      const aside = await findDraftAside(fs, cryptoKey, old)
      if (aside) {
        await moveDraftAside(fs, aside)
      }
      await writeDeviceStoreRow(fs, old, null)
      onDropped(old, aside)
    }
  }

  return {
    finish,
    /** The draft kept for this empty place under a former host, moved here. Those that stay are not. */
    async take(
      cryptoKey: AESEncryptionKey,
      row: DeviceStoreRow,
      former: readonly string[]
    ): Promise<DeviceStoreRead | null> {
      for (const hostId of staysUnderMergedHost(row.key) ? [] : former) {
        const old = rowUnder(hostId, row)
        const found = await readDeviceStoreRow(fs, cryptoKey, old)
        // One that doesn't open stays there, and the others are gone through.
        if (found !== null && found !== UNREADABLE) {
          await finish(cryptoKey, old, found)
          const sealed = await sealDeviceStoreRow(cryptoKey, row, found.value, hostId)
          await writeDeviceStoreRow(fs, row, sealed)
          const moved = { value: found.value, bytes: sealed.byteLength, from: hostId }
          await finish(cryptoKey, row, moved)
          return moved
        }
      }
      return null
    }
  }
}
