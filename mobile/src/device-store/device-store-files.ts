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
/** A draft that didn't open when another was to take its place. Nothing opens it; it goes with its host
 *  or, like any draft, with age. */
export const ASIDE_SUFFIX = '.kept'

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

/** A draft is there that doesn't open. Its file stays, as nothing else has its text. */
export const UNREADABLE = 'unreadable'
type Outcome<T> = T | null | typeof UNREADABLE

type Opened = { value: string; from?: string }
type Open = (bytes: Uint8Array) => Promise<Opened | null>
/** One name a row's file may have, and how it opens. */
type Place = { readonly uri: string; readonly open: Open }

function draftPlaces(cryptoKey: AESEncryptionKey, row: DeviceStoreRow): Place[] {
  const keyed: Place = {
    uri: row.uri,
    open: (bytes) => openDraftFile(cryptoKey, row.hostId, fileNameOf(row.uri), bytes)
  }
  return row.unkeyedUri === null
    ? [keyed]
    : [{ uri: row.unkeyedUri, open: openUnkeyed(cryptoKey, row) }, keyed]
}

const openUnkeyed =
  (cryptoKey: AESEncryptionKey, row: DeviceStoreRow): Open =>
  async (bytes) => {
    const value = await openDeviceStoreValue(cryptoKey, row, bytes)
    return value === null ? null : { value }
  }

/** Null for absence. Rejects for a file that can't be read now. */
export async function readDeviceStoreRow(
  fs: GenerationFileSystem,
  cryptoKey: AESEncryptionKey,
  row: DeviceStoreRow
): Promise<Outcome<DeviceStoreRead>> {
  if (row.table === 'cache') {
    const read = await readSealedFile(fs, { uri: row.uri, open: openUnkeyed(cryptoKey, row) })
    if (read === UNREADABLE) {
      await fs.delete(row.uri)
      return null
    }
    return read
  }
  let isUnreadable = false
  for (const place of draftPlaces(cryptoKey, row)) {
    const read = await readDraftFile(fs, place)
    if (read !== null && read !== UNREADABLE) {
      return place.uri === row.unkeyedUri ? { ...read, isUnkeyed: true } : read
    }
    isUnreadable ||= read === UNREADABLE
  }
  return isUnreadable ? UNREADABLE : null
}

async function readSealedFile(
  fs: GenerationFileSystem,
  { uri, open }: Place
): Promise<Outcome<DeviceStoreRead>> {
  // Twice, as a read that went wrong once says nothing of the file.
  for (let tries = 0; tries < 2; tries += 1) {
    const bytes = await fs.readBytes(uri)
    if (!bytes) {
      return null
    }
    const opened = await open(bytes)
    if (opened) {
      return { value: opened.value, from: opened.from, bytes: bytes.byteLength }
    }
  }
  return UNREADABLE
}

// Drafts prefer a decrypting .tmp: it is always newer, since a crash fell between its write and the move.
async function readDraftFile(
  fs: GenerationFileSystem,
  { uri, open }: Place
): Promise<Outcome<DeviceStoreRead>> {
  const tmpUri = uri + DRAFT_TMP_SUFFIX
  const newer = await readSealedFile(fs, { uri: tmpUri, open })
  if (newer !== null && newer !== UNREADABLE) {
    await fs.delete(uri)
    await fs.moveFile(tmpUri, uri)
    return newer
  }
  return (await readSealedFile(fs, { uri, open })) ?? newer
}

/** What a change to a draft finds there and must not lose: its file, its size and where it is to go. */
export type DraftAside = { readonly from: string; readonly uri: string; readonly bytes: number }

/** The draft's file that doesn't open, if any. `wasMissed`: neither did one that now opens when it was
 *  last asked for, so nobody has seen what is replaced. A place keeps only the latest. */
export async function findDraftAside(
  fs: GenerationFileSystem,
  cryptoKey: AESEncryptionKey,
  row: DeviceStoreRow,
  wasMissed = false
): Promise<DraftAside | null> {
  for (const { uri, open } of row.table === 'draft' ? draftPlaces(cryptoKey, row) : []) {
    // Beside its target a .tmp that doesn't open is a write that was cut off.
    for (const from of [uri, uri + DRAFT_TMP_SUFFIX]) {
      const read = await readSealedFile(fs, { uri: from, open })
      if (read === UNREADABLE || (read && wasMissed)) {
        const bytes = read === UNREADABLE ? await fs.fileSize(from) : read.bytes
        return { from, uri: row.uri + ASIDE_SUFFIX, bytes: bytes ?? 0 }
      }
      if (read) {
        break
      }
    }
  }
  return null
}

export async function moveDraftAside(fs: GenerationFileSystem, aside: DraftAside): Promise<void> {
  await fs.delete(aside.uri)
  await fs.moveFile(aside.from, aside.uri)
}

/** A draft file's name without its place on the disk or what it holds. */
export const draftFileId = (hostId: string, key: string): string =>
  `${deriveHostCacheKey(hostId)}/${bytesToHex(sha256(key))}`

// Cache rows are written in place (a torn write reads as a miss). Draft rows must never come back as
// nothing, and SDK 55 File.move can't overwrite, so: write .tmp, delete the target, move .tmp over it.
// A draft that is there is lost, so `findDraftAside` goes first.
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
