import AsyncStorage from '@react-native-async-storage/async-storage'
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
