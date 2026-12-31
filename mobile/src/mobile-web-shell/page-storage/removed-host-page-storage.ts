import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import { STORED_HOST_PROFILES_STORAGE_KEY } from '../../host-catalog/host-metadata-store'
import { appKey } from '../../storage/app-storage-names'
import { persistMirrored } from '../../storage/mirrored-storage-keys'
import { isHostWorkspaceStorageKey, workspaceOfStorageKey } from './page-storage-keys'

/** `keepDrafts`: they stay to be found under this host, which was merged into another. */
export async function forgetHostPageStorage(
  hostId: string,
  { keepDrafts = false }: { keepDrafts?: boolean } = {}
): Promise<void> {
  const drafts = appKey('terminalDrafts:')
  const keys = await AsyncStorage.getAllKeys()
  await Promise.all(
    keys
      .filter((key) => key === appKey(`pins:${hostId}`) || isHostWorkspaceStorageKey(key, hostId))
      .filter((key) => !(keepDrafts && key.startsWith(drafts)))
      .map((key) => persistMirrored(key, null))
  )
}

/** The workspaces this phone keeps anything for on a host. */
export async function hostWorkspaceIds(hostId: string): Promise<string[]> {
  const keys = await AsyncStorage.getAllKeys()
  return keys.flatMap((key) => workspaceOfStorageKey(key, hostId) ?? [])
}

const hostListSchema = z.array(z.looseObject({ id: z.string() }))

/** The drafts a removal left behind when it was cut off, which nothing shows any more. Only a list of
 *  hosts that can be read whole says that one was removed. */
export async function forgetRemovedHostsDrafts(): Promise<void> {
  const prefix = appKey('terminalDrafts:')
  // Read before the hosts, so the drafts of one that is added meanwhile are never taken for left behind.
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(prefix))
  const raw = keys.length > 0 ? await AsyncStorage.getItem(STORED_HOST_PROFILES_STORAGE_KEY) : null
  if (raw === null) {
    return
  }
  // Throws for one that is cut short or not a list.
  const hosts = JSON.stringify(hostListSchema.parse(JSON.parse(raw)))
  for (const key of keys) {
    const hostId = decodeURIComponent(key.slice(prefix.length).split(':', 1)[0]!)
    // Named anywhere in the list, even in a field this version doesn't know, is still there.
    if (!hosts.includes(JSON.stringify(hostId))) {
      await persistMirrored(key, null)
    }
  }
}
