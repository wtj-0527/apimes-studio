import { letsSameAccountIn } from '#shared/settings/apimes-global-settings'
import { isPlainRecord } from '#shared/validation/plain-record'
import { openWritableProfileStateDatabase } from '../database/profile-state-database'
import { parseProfileStateRoot } from '../documents/profile-state-document-validation'
import {
  readProfileStateDomain,
  readProfileStateDomainsWithRevisionFromDatabase
} from '../documents/profile-state-domain-reader'
import { writeProfileStateDomains } from '../documents/profile-state-domain-writes'

type ProfileDatabase = { profileId: string; databaseFile: string }

/** Settings that let no other computer of the account connect by itself, until it is turned on again. */
export const withSameAccountOff = (settings: unknown): Record<string, unknown> => ({
  ...(isPlainRecord(settings) ? settings : {}),
  apimesSameAccountComputers: false
})

/** Whether what a recovery replaces had it off, or can't tell any more. */
export function wasSameAccountOff({ profileId, databaseFile }: ProfileDatabase): boolean {
  const settings = readProfileStateDomain(databaseFile, profileId, 'settings')
  return settings.kind === 'value'
    ? !isPlainRecord(settings.value) || !letsSameAccountIn(settings.value)
    : settings.kind === 'unreadable'
}

export function withSameAccountOffInJson(rawJson: string): string {
  const state = parseProfileStateRoot(rawJson)
  return JSON.stringify({ ...state, settings: withSameAccountOff(state.settings) })
}

/** In a database that isn't in use yet, which stays one file. Returns the revision it was written at. */
export function turnSameAccountOff({ profileId, databaseFile }: ProfileDatabase): number {
  const { db } = openWritableProfileStateDatabase(databaseFile, profileId)
  try {
    const read = readProfileStateDomainsWithRevisionFromDatabase(db, ['settings'])
    if (read.kind === 'unreadable') {
      throw read.error
    }
    const payload = JSON.stringify(withSameAccountOff(read.values.get('settings')))
    const expectedRevision = read.revision
    const replacements = [{ domain: 'settings', payload, expectedRevision }]
    const { revision } = writeProfileStateDomains(db, { expectedRevision, replacements })
    db.pragma('journal_mode = DELETE')
    return revision
  } finally {
    db.close()
  }
}
