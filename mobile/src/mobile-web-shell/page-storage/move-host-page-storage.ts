import AsyncStorage from '@react-native-async-storage/async-storage'
import { isPlainRecord } from '../../../../src/shared/validation/plain-record'
import {
  parseSavedDrafts,
  savedDraftsValue
} from '../../session/native-chat/composer/drafts/mobile-native-chat-saved-drafts'
import { appKey } from '../../storage/app-storage-names'
import { persistMirrored, persistMirroredReadBack } from '../../storage/mirrored-storage-keys'
import {
  isHostWorkspaceStorageKey,
  PAGE_STORAGE_MAX_VALUE_CHARS,
  workspaceOfStorageKey
} from './page-storage-keys'

function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** Both hosts' chat drafts. Two for one chat become one, so neither is lost; doing it twice adds nothing. */
function joinedDrafts(now: unknown, old: unknown): unknown {
  const drafts = parseSavedDrafts(old)
  for (const [tab, draft] of parseSavedDrafts(now)) {
    const before = drafts.get(tab)
    const isJoined = !before || draft.text.includes(before.text)
    const extra = <T>(kept: readonly T[] = [], more: readonly T[] = []): T[] => {
      const has = new Set(kept.map((item) => JSON.stringify(item)))
      return [...kept, ...more.filter((item) => !has.has(JSON.stringify(item)))]
    }
    drafts.set(
      tab,
      before
        ? {
            ...before,
            ...draft,
            text: isJoined ? draft.text : [draft.text, before.text].filter(Boolean).join('\n'),
            skills: extra(draft.skills, before.skills),
            images: extra(draft.images, before.images),
            files: extra(draft.files, before.files),
            inFlight: extra(draft.inFlight, before.inFlight),
            queued: extra(draft.queued, before.queued)
          }
        : draft
    )
  }
  return savedDraftsValue(drafts)
}

function joined(key: string, now: string | null, old: string): string {
  const [mine, theirs] = [parsed(now ?? 'null'), parsed(old)]
  if (now === null || mine === null) {
    return old
  }
  if (key.startsWith(appKey('terminalDrafts:'))) {
    return JSON.stringify(joinedDrafts(mine, theirs)) ?? now
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    return JSON.stringify([...new Set([...mine, ...theirs])])
  }
  return isPlainRecord(mine) && isPlainRecord(theirs) ? JSON.stringify({ ...theirs, ...mine }) : now
}

/** What another host would keep with one host's pins, chat drafts and choices added. Changes nothing, and
 *  throws when it is more than one page may hold. */
export async function joinedPageStorage(
  fromHostId: string,
  toHostId: string
): Promise<{ from: string; to: string; value: string }[]> {
  const pins = (hostId: string) => appKey(`pins:${hostId}`)
  const all: { from: string; to: string; value: string }[] = []
  for (const from of await AsyncStorage.getAllKeys()) {
    const isPins = from === pins(fromHostId)
    if (!isPins && !isHostWorkspaceStorageKey(from, fromHostId)) {
      continue
    }
    const to = isPins
      ? pins(toHostId)
      : from.replace(encodeURIComponent(fromHostId), encodeURIComponent(toHostId))
    const old = await AsyncStorage.getItem(from)
    if (old === null) {
      continue
    }
    const value = joined(to, await AsyncStorage.getItem(to), old)
    if (value.length > PAGE_STORAGE_MAX_VALUE_CHARS && value !== old) {
      throw new Error('both hosts keep more than one page may hold')
    }
    all.push({ from, to, value })
  }
  return all
}

/** Each leaves its old place only once it is in the new one, so going on brings nothing back. */
export async function moveHostPageStorage(fromHostId: string, toHostId: string): Promise<void> {
  for (const { from, to, value } of await joinedPageStorage(fromHostId, toHostId)) {
    if ((await persistMirroredReadBack(to, value)) !== value) {
      throw new Error('a page could not be moved')
    }
    await persistMirrored(from, null)
  }
}

/** The workspaces this phone kept anything for on a host. */
export async function hostWorkspaceIds(hostId: string): Promise<string[]> {
  const keys = await AsyncStorage.getAllKeys()
  return keys.flatMap((key) => workspaceOfStorageKey(key, hostId) ?? [])
}
