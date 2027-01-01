import type {
  DeviceStore,
  DeviceStoreOptions,
  DeviceStoreReadResult,
  DeviceStoreWriteResult
} from './device-store-contract'
import type { AESEncryptionKey } from 'expo-crypto'
import { Directory, Paths } from 'expo-file-system'
import { AppState } from 'react-native'
import { createExpoGenerationFileSystem } from '../mobile-web-shell/generations/generation-store-file-system'
import { staysUnderMergedHost } from '../drafts/merged-host-draft-keys'
import { formerHostIds, loadStoredHostProfiles } from '../host-catalog/host-metadata-store'
import { forgetRemovedHostsDrafts } from '../mobile-web-shell/page-storage/removed-host-page-storage'
import {
  readPairingKeychainItem,
  writePairingKeychainItem
} from '../host-credentials/pairing-keychain'
import {
  createRootIndex,
  DEVICE_STORE_CAPS,
  evictLeastRecentlyUsed,
  forgetIndexedDirectory,
  forgetIndexedFile,
  keepOnlyIndexedFiles,
  recordIndexedFile,
  resetRootIndex,
  seedRootIndex,
  wouldExceedCap,
  type RootIndex
} from './device-store-eviction'
import {
  DEVICE_STORE_TABLES,
  deviceStoreRows,
  findDraftAside,
  hostDirectoryUri,
  moveDraftAside,
  readDeviceStoreRow,
  sealDeviceStoreRow,
  UNREADABLE,
  writeDeviceStoreRow,
  type DeviceStoreRow,
  type DraftAside
} from './device-store-files'
import { DEVICE_STORE_KEY_ITEM, loadDeviceStoreKey } from './device-store-key'
import type { DeviceStoreTable } from './device-store-seal'
import { DEVICE_STORE_MAX_VALUE_LENGTH } from './device-store-value-codec'
import { createDraftKeyScan } from './draft-key-scan'
import { createFormerDraftMoves } from './former-draft-moves'

const FAILED = 'failed'
const UNAVAILABLE: DeviceStoreWriteResult = { written: false, refusal: 'unavailable' }

/** Hosts whose drafts were wiped: a page still open or a retry must not write one back. */
function wipedDraftHosts(loadPairedHostIds: DeviceStoreOptions['loadPairedHostIds']) {
  const wiped = new Set<string>()
  return {
    add: (hostId: string) => void wiped.add(hostId),
    async isGone(hostId: string): Promise<boolean> {
      if (!wiped.has(hostId)) {
        return false
      }
      const paired = await loadPairedHostIds().catch(() => null)
      if (paired?.includes(hostId)) {
        wiped.delete(hostId)
        return false
      }
      return true
    }
  }
}

export function createDeviceStore(options: DeviceStoreOptions): DeviceStore {
  const fs = options.fileSystem
  const { roots } = options
  const indexes: Record<DeviceStoreTable, RootIndex> = {
    cache: createRootIndex(),
    draft: createRootIndex()
  }
  /** Counts what is on disk for a row now; null when that is nothing. */
  const count = (row: DeviceStoreRow, bytes: number | null, isUnkeyed = false): void => {
    const index = indexes[row.table]
    const uri = isUnkeyed && row.unkeyedUri !== null ? row.unkeyedUri : row.uri
    for (const other of [row.uri, row.unkeyedUri]) {
      if (other !== null && (other !== uri || bytes === null)) {
        forgetIndexedFile(index, other)
      }
    }
    if (bytes !== null) {
      recordIndexedFile(index, uri, bytes, Date.now())
      if (row.table === 'draft' && !isUnkeyed) {
        draftKeys.note(row)
      }
    }
  }
  const draftKeys = createDraftKeyScan(fs, roots)
  const countAside = (aside: DraftAside | null): void => {
    if (aside) {
      recordIndexedFile(indexes.draft, aside.uri, aside.bytes, Date.now())
    }
  }
  const moves = createFormerDraftMoves(fs, roots, (row, aside) => {
    count(row, null)
    countAside(aside)
  })
  /** The drafts that were last asked for in vain, by file. */
  const missed = new Set<string>()
  /** The hosts an empty place may take a draft from; null when that can't be told now. */
  const formerOf = async (
    hostId: string,
    table: DeviceStoreTable,
    settled: readonly PromiseSettledResult<unknown>[]
  ): Promise<readonly string[] | null> => {
    const isEmpty = settled.some((end) => end.status === 'fulfilled' && end.value === null)
    return table === 'draft' && isEmpty && options.formerHostIds
      ? options.formerHostIds(hostId).catch(() => null)
      : []
  }
  // Draft writes and the tmp-wins read are several file steps; one queue keeps them from interleaving.
  let tail: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task)
    tail = run.catch(() => undefined)
    return run
  }

  let key: AESEncryptionKey | null = null
  let opening: Promise<'ready' | 'unavailable'> | null = null

  const hasStoredValues = async (): Promise<boolean> => {
    for (const table of DEVICE_STORE_TABLES) {
      if ((await fs.list(roots[table])).length > 0) {
        return true
      }
    }
    return false
  }
  const wipeAllValues = async (): Promise<void> => {
    for (const table of DEVICE_STORE_TABLES) {
      await fs.delete(roots[table])
      resetRootIndex(indexes[table])
    }
  }

  const open = (): Promise<'ready' | 'unavailable'> => {
    if (key) {
      return Promise.resolve('ready')
    }
    opening ??= enqueue(async () => {
      key = await loadDeviceStoreKey({ keychain: options.keychain, hasStoredValues, wipeAllValues })
      return key ? 'ready' : 'unavailable'
    }).finally(() => {
      opening = null
    })
    return opening
  }

  const seedRoot = (
    table: DeviceStoreTable,
    exact: boolean,
    runStep: (slice: () => Promise<void>) => Promise<void> = enqueue
  ): Promise<void> =>
    seedRootIndex({
      fs,
      table,
      exact,
      rootUri: roots[table],
      index: indexes[table],
      now: Date.now(),
      loadPairedHostIds: options.loadPairedHostIds,
      runSlice: (slice) =>
        runStep(slice).then(
          () => true,
          () => false
        )
    })

  // LRU order needs every file, so the first time the cache's estimate crosses its cap, one exact pass lists
  // it (in idle slices, while other writes go on) and eviction runs on the exact total. The cache write that
  // crossed the cap waits for it; that happens once a session, again only to retry a pass that missed files.
  let exactCachePass: Promise<void> | null = null
  const runExactCachePass = (): Promise<void> => {
    exactCachePass ??= enqueue(async () => keepOnlyIndexedFiles(indexes.cache))
      .then(() => seedRoot('cache', true))
      .finally(() => {
        exactCachePass = null
      })
    return exactCachePass
  }
  const enforceCacheCap = async (): Promise<void> => {
    const index = indexes.cache
    if (!index.seeded || index.total <= DEVICE_STORE_CAPS.cache) {
      return
    }
    if (!index.exact) {
      await runExactCachePass()
    }
    // A failed eviction retries on the next write.
    await enqueue(() => evictLeastRecentlyUsed(fs, index, DEVICE_STORE_CAPS.cache)).catch(
      () => undefined
    )
  }

  let maintenance: Promise<void> | null = null
  const fencedCacheHosts = new Set<string>()
  const wipedDrafts = wipedDraftHosts(options.loadPairedHostIds)

  // The first key load heads the queue, so every call runs behind it in call order. An unavailable store
  // stays unavailable until open() runs again (the next foreground), not per call.
  void open()

  return {
    open,
    read(hostId, table, keys) {
      return enqueue(async (): Promise<DeviceStoreReadResult> => {
        const cryptoKey = key
        if (!cryptoKey) {
          return { status: 'unavailable' }
        }
        // Distinct keys touch distinct files, so their native reads and decrypts can overlap.
        const rows = deviceStoreRows(roots, hostId, table, Array.from(new Set(keys)))
        // Settle every row before releasing the queue, so no draft recovery outlives this task.
        const settled = await Promise.allSettled(
          rows.map((row) => readDeviceStoreRow(fs, cryptoKey, row))
        )
        const former = await formerOf(hostId, table, settled)
        const byKey = new Map<string, string | null>()
        // Unreadable is not absent: say so, and delete nothing.
        const unread: string[] = []
        const failed: string[] = []
        for (const [at, row] of rows.entries()) {
          const outcome = settled[at]!
          const read =
            outcome.status === 'rejected' || (outcome.value === null && former === null)
              ? FAILED
              : (outcome.value ??
                (await moves.take(cryptoKey, row, former ?? []).catch(() => FAILED)))
          if (read === FAILED || read === UNREADABLE) {
            const list = read === FAILED ? failed : unread
            list.push(row.key)
            missed.add(row.uri)
            continue
          }
          missed.delete(row.uri)
          count(row, read?.bytes ?? null, read?.isUnkeyed)
          byKey.set(row.key, read?.value ?? null)
          if (read?.isUnkeyed) {
            // From now on it names itself. It stays as it is until that is written.
            await sealDeviceStoreRow(cryptoKey, row, read.value)
              .then(async (sealed) => {
                const aside = await findDraftAside(fs, cryptoKey, row)
                if (aside) {
                  await moveDraftAside(fs, aside)
                }
                await writeDeviceStoreRow(fs, row, sealed)
                count(row, sealed.byteLength)
                countAside(aside)
              })
              .catch(() => undefined)
          }
        }
        const values = keys.map((valueKey) => byKey.get(valueKey) ?? null)
        const reads = unread.length > 0 ? { values, unread } : { values }
        return failed.length > 0
          ? { status: 'unavailable', reads: { ...reads, failed } }
          : { status: 'ok', ...reads }
      })
    },
    async write(hostId, table, ops) {
      if (ops.some((op) => op.value !== null && op.value.length > DEVICE_STORE_MAX_VALUE_LENGTH)) {
        return { written: false, refusal: 'too-large' }
      }
      const result = await enqueue(async (): Promise<DeviceStoreWriteResult> => {
        const cryptoKey = key
        // Checked in turn, so a write queued before a revocation's wipe lands before it and is wiped.
        if (!cryptoKey || (table === 'cache' && fencedCacheHosts.has(hostId))) {
          return UNAVAILABLE
        }
        if (table === 'draft' && (await wipedDrafts.isGone(hostId))) {
          return UNAVAILABLE
        }
        const index = indexes[table]
        const rows = deviceStoreRows(
          roots,
          hostId,
          table,
          ops.map((op) => op.key)
        )
        try {
          const moved =
            table === 'draft' ? rows.filter((row) => !staysUnderMergedHost(row.key)) : []
          const former = moved.length > 0 ? ((await options.formerHostIds?.(hostId)) ?? []) : []
          for (const row of former.length > 0 ? moved : []) {
            const read = await readDeviceStoreRow(fs, cryptoKey, row)
            if (read !== null && read !== UNREADABLE) {
              await moves.finish(cryptoKey, row, read)
            }
          }
          const sealed = await Promise.all(
            ops.map(async (op, at) => {
              const row = rows[at]!
              const bytes =
                op.value === null ? null : await sealDeviceStoreRow(cryptoKey, row, op.value)
              return { row, bytes }
            })
          )
          const findAsides = async (): Promise<Map<string, DraftAside>> => {
            const found = new Map<string, DraftAside>()
            for (const row of rows) {
              const aside = found.has(row.uri)
                ? null
                : await findDraftAside(fs, cryptoKey, row, missed.has(row.uri))
              if (aside) {
                found.set(row.uri, aside)
              }
            }
            return found
          }
          let asides = await findAsides()
          if (asides.size > 0 && !index.exact) {
            // A copy adds to what is there, so that is counted first. In this turn: a later write or wipe
            // must not overtake this one.
            await seedRoot('draft', true, (slice) => slice())
            asides = await findAsides()
          }
          const kept = [...asides.values()].map(({ uri, bytes }) => ({ uri, size: bytes }))
          const replaced = sealed.flatMap(({ row, bytes }) => [
            { uri: row.uri, size: bytes?.byteLength ?? null },
            ...(row.unkeyedUri === null ? [] : [{ uri: row.unkeyedUri, size: null }])
          ])
          if (
            table === 'draft' &&
            wouldExceedCap(index, DEVICE_STORE_CAPS.draft, [...kept, ...replaced])
          ) {
            return { written: false, refusal: 'over-cap' } as const
          }
          for (const { row, bytes } of sealed) {
            const aside = asides.get(row.uri)
            if (aside) {
              await moveDraftAside(fs, aside)
              asides.delete(row.uri)
              countAside(aside)
            }
            await writeDeviceStoreRow(fs, row, bytes)
            missed.delete(row.uri)
            count(row, bytes?.byteLength ?? null)
          }
        } catch {
          return UNAVAILABLE
        }
        return { written: true } as const
      })
      if (result.written && table === 'cache') {
        await enforceCacheCap()
      }
      return result
    },
    async draftKeys(hostId) {
      await enqueue(async () => undefined)
      return key ? draftKeys.scan(key, hostId, enqueue).catch(() => null) : null
    },
    fenceHostCache(hostId, fenced) {
      void (fenced ? fencedCacheHosts.add(hostId) : fencedCacheHosts.delete(hostId))
    },
    wipeHost(hostId, tables = DEVICE_STORE_TABLES) {
      return enqueue(async () => {
        if (tables.includes('draft')) {
          wipedDrafts.add(hostId)
        }
        for (const table of tables) {
          const hostUri = hostDirectoryUri(roots, table, hostId)
          await fs.delete(hostUri)
          forgetIndexedDirectory(indexes[table], hostUri)
        }
        if (tables.includes('draft')) {
          draftKeys.forget(hostId)
          const prefix = `${hostDirectoryUri(roots, 'draft', hostId)}/`
          ;[...missed].filter((uri) => uri.startsWith(prefix)).forEach((uri) => missed.delete(uri))
        }
      })
    },
    runLaunchMaintenance() {
      maintenance ??= (async () => {
        const { cache, draft } = indexes
        if (!draft.seeded || !draft.complete) {
          await seedRoot('draft', true)
        }
        // An incomplete estimate can't be topped up without counting buckets twice, so a retry lists every file.
        if (!cache.seeded) {
          await seedRoot('cache', false)
        } else if (!cache.complete) {
          await runExactCachePass()
        }
        await enforceCacheCap()
      })().finally(() => {
        maintenance = null
      })
      return maintenance
    }
  }
}

let processStore: DeviceStore | null = null
let started = false

export function processDeviceStore(): DeviceStore {
  if (processStore === null) {
    const roots = {
      cache: new Directory(Paths.cache, 'apimes-store', 'v1').uri,
      draft: new Directory(Paths.document, 'apimes-drafts', 'v1').uri
    }
    processStore = createDeviceStore({
      fileSystem: createExpoGenerationFileSystem(roots.cache),
      roots,
      keychain: {
        read: () => readPairingKeychainItem(DEVICE_STORE_KEY_ITEM),
        write: (hexKey) => writePairingKeychainItem(DEVICE_STORE_KEY_ITEM, hexKey)
      },
      loadPairedHostIds: async () =>
        (await loadStoredHostProfiles())?.flatMap(({ id, mergedFrom = [] }) => [
          id,
          ...mergedFrom
        ]) ?? null,
      formerHostIds
    })
  }
  return processStore
}

// Once per process, after the splash: the sweeps' AsyncStorage and file reads would otherwise compete with
// the launch work that holds the splash. Native Home's first read may have loaded the key already. Runs the launch sweeps
// and index seed in idle slices, and on each return to the foreground retries an unavailable store and a
// pass that missed files.
export function startDeviceStore(): void {
  if (started) {
    return
  }
  started = true
  const store = processDeviceStore()
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      void store.open()
      void store.runLaunchMaintenance().catch(() => undefined)
    }
  })
  void store.runLaunchMaintenance().catch(() => undefined)
  void forgetRemovedHostsDrafts().catch(() => undefined)
}

// Removal doesn't wait on this; the launch sweeps catch a crash in between.
export function wipeHostStore(hostId: string): Promise<void> {
  return processDeviceStore().wipeHost(hostId)
}
