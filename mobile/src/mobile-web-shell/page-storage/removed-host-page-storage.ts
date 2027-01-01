import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import { STORED_HOST_PROFILES_STORAGE_KEY } from '../../host-catalog/host-metadata-store'
import { appKey } from '../../storage/app-storage-names'
import { persistMirrored } from '../../storage/mirrored-storage-keys'
import { isHostWorkspaceStorageKey, workspaceOfStorageKey } from './page-storage-keys'

const forgotten = new Set<string>()
const DRAFTS = appKey('terminalDrafts:')
const REMOVED = appKey('removedHost:')

const isHostKey = (key: string, hostId: string): boolean =>
  key === appKey(`pins:${hostId}`) || isHostWorkspaceStorageKey(key, hostId)

/** Whether the key is of a computer removed since the app started: a page still open must not store it. */
export const isForgottenHostKey = (key: string, hostId: string): boolean =>
  forgotten.has(hostId) && isHostKey(key, hostId)

/** `keepDrafts`: they stay to be found under this host, which was merged into another. */
export async function forgetHostPageStorage(
  hostId: string,
  { keepDrafts = false }: { keepDrafts?: boolean } = {}
): Promise<void> {
  const mark = REMOVED + encodeURIComponent(hostId)
  if (!keepDrafts) {
    forgotten.add(hostId)
    // Stays until all is cleared, so a start after a cut-off knows this one was removed.
    await AsyncStorage.setItem(mark, '1').catch(() => undefined)
  }
  const keys = await AsyncStorage.getAllKeys()
  await Promise.all(
    keys
      .filter((key) => isHostKey(key, hostId))
      .filter((key) => !(keepDrafts && key.startsWith(DRAFTS)))
      .map((key) => persistMirrored(key, null))
  )
  if (!keepDrafts) {
    await AsyncStorage.removeItem(mark)
  }
}

/** The workspaces this phone keeps anything for on a host. */
export async function hostWorkspaceIds(hostId: string): Promise<string[]> {
  const keys = await AsyncStorage.getAllKeys()
  return keys.flatMap((key) => workspaceOfStorageKey(key, hostId) ?? [])
}

const hostListSchema = z.array(z.looseObject({ id: z.string() }))

/** The drafts a removal left behind when it was cut off, which nothing shows any more. Only a list of
 *  hosts that can be read whole says that one was removed, or the mark its removal left. */
export async function forgetRemovedHostsDrafts(): Promise<void> {
  // Read before the hosts, so the drafts of one that is added meanwhile are never taken for left behind.
  const keys = await AsyncStorage.getAllKeys()
  const drafts = keys.filter((key) => key.startsWith(DRAFTS))
  const marks = keys.filter((key) => key.startsWith(REMOVED))
  const raw =
    drafts.length + marks.length > 0
      ? await AsyncStorage.getItem(STORED_HOST_PROFILES_STORAGE_KEY)
      : null
  if (raw === null) {
    return
  }
  // Throws for one that is cut short or not a list.
  const list = z.array(z.unknown()).parse(JSON.parse(raw))
  const isWhole = hostListSchema.safeParse(list).success
  const hosts = JSON.stringify(list)
  for (const key of drafts) {
    const id = key.slice(DRAFTS.length).split(':', 1)[0]!
    const isRemoved = isWhole || marks.includes(REMOVED + id)
    // Named anywhere in the list, even in a field this version doesn't know, is still there.
    if (isRemoved && !hosts.includes(JSON.stringify(decodeURIComponent(id)))) {
      await persistMirrored(key, null)
    }
  }
  await Promise.all(marks.map((mark) => AsyncStorage.removeItem(mark)))
}
