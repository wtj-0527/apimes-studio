import type { GenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import type { DeviceStoreRoots } from './device-store-files'
import type { DeviceStoreKeychain } from './device-store-key'
import type { DeviceStoreTable } from './device-store-seal'
import type { DraftKeys } from './draft-key-scan'

export type DeviceStoreWriteOp = { readonly key: string; readonly value: string | null }

export type DeviceStoreRefusal = 'too-large' | 'over-cap' | 'unavailable'

export type DeviceStoreWriteResult =
  | { readonly written: true }
  | { readonly written: false; readonly refusal: DeviceStoreRefusal }

export type DeviceStoreReads = {
  readonly values: readonly (string | null)[]
  /** The keys whose draft is there and doesn't open; null among the values. */
  readonly unread?: readonly string[]
  /** Those that can't be read now, so whether one is there isn't known; null too. */
  readonly failed?: readonly string[]
}
/** `unavailable` has what was read all the same, where only some of it can't be read now. */
export type DeviceStoreReadResult =
  | ({ readonly status: 'ok' } & DeviceStoreReads)
  | { readonly status: 'unavailable'; readonly reads?: DeviceStoreReads }

export type DeviceStore = {
  // Values come back in key order; null is a miss, or a draft that doesn't open, which a write there keeps.
  read(
    hostId: string,
    table: DeviceStoreTable,
    keys: readonly string[]
  ): Promise<DeviceStoreReadResult>
  // Resolves once every op is on disk, applied in order; a null value deletes.
  write(
    hostId: string,
    table: DeviceStoreTable,
    ops: readonly DeviceStoreWriteOp[]
  ): Promise<DeviceStoreWriteResult>
  // The keys of this host's drafts. One saved by an older version is named once it has been read again.
  // Null while they can't be read.
  draftKeys(hostId: string): Promise<DraftKeys | null>
  // Every table by default; a revoked host loses only its cached screens and keeps drafts until removal.
  wipeHost(hostId: string, tables?: readonly DeviceStoreTable[]): Promise<void>
  // While a host is revoked its cache refuses writes, so a page's pending flush can't bring a wipe back.
  fenceHostCache(hostId: string, fenced: boolean): void
  // Loads the key unless it is already loaded; an unavailable store retries here.
  open(): Promise<'ready' | 'unavailable'>
  // The launch pass over both roots. Later runs redo only a pass that missed files.
  runLaunchMaintenance(): Promise<void>
}

export type DeviceStoreOptions = {
  readonly fileSystem: GenerationFileSystem
  readonly roots: DeviceStoreRoots
  readonly keychain: DeviceStoreKeychain
  // Null when the host list can't be read.
  loadPairedHostIds(): Promise<readonly string[] | null>
  // Hosts merged into this one, whose drafts it goes on with.
  formerHostIds?(hostId: string): Promise<readonly string[]>
}
