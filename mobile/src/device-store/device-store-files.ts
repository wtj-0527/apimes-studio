import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import type { AESEncryptionKey } from 'expo-crypto'
import { joinUri } from '../mobile-web-shell/generations/generation-cache-uri'
import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { deriveHostCacheKey } from '../mobile-web-shell/generations/host-cache-key'
import {
  openDeviceStoreValue,
  sealDeviceStoreValue,
  type DeviceStoreTable,
  type DeviceStoreValueBinding
} from './device-store-seal'
import { openDraftFile, sealDraftFile } from './draft-file-seal'

// cache: <Caches>/apimes-store/v1 (purgeable, never backed up); draft: <Documents>/apimes-drafts/v1.
export type DeviceStoreRoots = Readonly<Record<DeviceStoreTable, string>>

export const DEVICE_STORE_TABLES: readonly DeviceStoreTable[] = ['cache', 'draft']
export const DRAFT_TMP_SUFFIX = '.tmp'
/** A draft that names its own key. Older versions don't know the name, so they leave the file alone
 *  where they would delete one that they can't open. */
export const KEYED_DRAFT_SUFFIX = '.k'

export type DeviceStoreRow = DeviceStoreValueBinding & {
  readonly uri: string
  /** Where older versions keep a draft. It goes before one at `uri`, which replaces it only once it is
   *  deleted. */
  readonly unkeyedUri: string | null
}
export type DeviceStoreRead = {
  readonly value: string
  readonly bytes: number
  /** The former host a draft was moved here from. */
  readonly from?: string
  readonly isUnkeyed?: boolean
}

// Disk shows only hashes: no host id, worktree or key ever lands in a path.
export function hostDirectoryUri(
  roots: DeviceStoreRoots,
  table: DeviceStoreTable,
  hostId: string
): string {
  return joinUri(roots[table], deriveHostCacheKey(hostId))
}

// 256 buckets per host: one directory listing is synchronous JSI and can't be split, so the launch seed
// lists one small bucket per idle slice instead of one host directory of thousands of files.
const BUCKET_HEX_CHARS = 2
// Known in advance, so the seed never lists a host directory of 256 entries in one blocking call.
export const DEVICE_STORE_BUCKETS: readonly string[] = Array.from({ length: 256 }, (_, at) =>
  at.toString(16).padStart(BUCKET_HEX_CHARS, '0')
)

export function deviceStoreRows(
  roots: DeviceStoreRoots,
  hostId: string,
  table: DeviceStoreTable,
  keys: readonly string[]
): DeviceStoreRow[] {
  const hostUri = hostDirectoryUri(roots, table, hostId)
  return keys.map((key) => {
    const name = bytesToHex(sha256(key))
    const uri = joinUri(hostUri, name.slice(0, BUCKET_HEX_CHARS), name)
    return table === 'draft'
      ? { hostId, table, key, uri: uri + KEYED_DRAFT_SUFFIX, unkeyedUri: uri }
      : { hostId, table, key, uri, unkeyedUri: null }
  })
}

const fileNameOf = (uri: string) => uri.slice(uri.lastIndexOf('/') + 1)

export function sealDeviceStoreRow(
  cryptoKey: AESEncryptionKey,
  row: DeviceStoreRow,
  value: string,
  from?: string
): Promise<Uint8Array> {
  return row.table === 'draft'
    ? sealDraftFile(cryptoKey, row.hostId, fileNameOf(row.uri), { key: row.key, from }, value)
    : sealDeviceStoreValue(cryptoKey, row, value)
}

// Null for absence; a file that fails its tag is torn or moved, so it is deleted and reads as a miss.
export async function readDeviceStoreRow(
  fs: GenerationFileSystem,
  cryptoKey: AESEncryptionKey,
  row: DeviceStoreRow
): Promise<DeviceStoreRead | null> {
  const openUnkeyed = async (bytes: Uint8Array) => {
    const value = await openDeviceStoreValue(cryptoKey, row, bytes)
    return value === null ? null : { value }
  }
  if (row.unkeyedUri === null) {
    return readSealedFile(fs, row.uri, openUnkeyed)
  }
  const unkeyed = await readDraftFile(fs, row.unkeyedUri, openUnkeyed)
  if (unkeyed) {
    return { ...unkeyed, isUnkeyed: true }
  }
  return readDraftFile(fs, row.uri, async (bytes) => {
    const opened = await openDraftFile(cryptoKey, row.hostId, fileNameOf(row.uri), bytes)
    return opened && { value: opened.value, from: opened.from }
  })
}

type Open = (bytes: Uint8Array) => Promise<{ value: string; from?: string } | null>

async function readSealedFile(
  fs: GenerationFileSystem,
  uri: string,
  open: Open
): Promise<DeviceStoreRead | null> {
  const bytes = await fs.readBytes(uri)
  const opened = bytes && (await open(bytes))
  if (bytes && !opened) {
    await fs.delete(uri)
  }
  return bytes && opened ? { ...opened, bytes: bytes.byteLength } : null
}

// Drafts prefer a decrypting .tmp: it is always newer, since a crash fell between its write and the move.
async function readDraftFile(
  fs: GenerationFileSystem,
  uri: string,
  open: Open
): Promise<DeviceStoreRead | null> {
  const tmpUri = uri + DRAFT_TMP_SUFFIX
  const newer = await readSealedFile(fs, tmpUri, open)
  if (newer) {
    await fs.delete(uri)
    await fs.moveFile(tmpUri, uri)
    return newer
  }
  return readSealedFile(fs, uri, open)
}

// Cache rows are written in place (a torn write reads as a miss). Draft rows must never come back as
// nothing, and SDK 55 File.move can't overwrite, so: write .tmp, delete the target, move .tmp over it.
export async function writeDeviceStoreRow(
  fs: GenerationFileSystem,
  row: DeviceStoreRow,
  sealed: Uint8Array | null
): Promise<void> {
  if (row.table === 'cache') {
    await (sealed ? fs.writeBytes(row.uri, sealed) : fs.delete(row.uri))
    return
  }
  const tmpUri = row.uri + DRAFT_TMP_SUFFIX
  if (!sealed) {
    await fs.delete(tmpUri)
    await fs.delete(row.uri)
    await deleteUnkeyed(fs, row)
    return
  }
  // A lone .tmp left by a crash is the only copy until upkeep promotes it; keep it before reusing the name.
  if (await fs.fileExists(tmpUri)) {
    await promoteLoneDraftTmp(fs, tmpUri)
  }
  await fs.writeBytes(tmpUri, sealed)
  await fs.delete(row.uri)
  await fs.moveFile(tmpUri, row.uri)
  await deleteUnkeyed(fs, row)
}

async function deleteUnkeyed(fs: GenerationFileSystem, row: DeviceStoreRow): Promise<void> {
  for (const uri of row.unkeyedUri === null
    ? []
    : [row.unkeyedUri + DRAFT_TMP_SUFFIX, row.unkeyedUri]) {
    if (await fs.fileExists(uri)) {
      await fs.delete(uri)
    }
  }
}

// The launch sweep can't check a .tmp's tag (disk holds only hashes, not the binding). The target is
// deleted only after the .tmp write finished, so a lone .tmp is the whole value and becomes the target.
// Beside its target it may be torn, and the reader settles it. Returns the target it promoted to.
export async function promoteLoneDraftTmp(
  fs: GenerationFileSystem,
  tmpUri: string
): Promise<string | null> {
  const target = tmpUri.slice(0, -DRAFT_TMP_SUFFIX.length)
  if (await fs.fileExists(target)) {
    return null
  }
  await fs.moveFile(tmpUri, target)
  return target
}
