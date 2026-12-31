// Which numbered attempt of which editor made which version, kept in the same list as the versions.
import type { ChatFileAttempt } from '#shared/chat-files/chat-file-attempt'
import type { ChatFileBase, ChatFileWriter } from '#shared/chat-files/chat-file-edit'
import { baseVersionOf } from './chat-file-kept-text'
import {
  type ChatFileManifest,
  type KeptVersion,
  sha256,
  type WriterAttempts
} from './chat-file-manifest'

/** Editors remembered per writer, and writers per file. */
const EDITORS_MAX = 50
const WRITERS_MAX = 200

/** An attempt and whom the host knows to be making it; only that writer's own are ever looked at. */
export type NumberedAttempt = { attempt?: ChatFileAttempt | undefined; by: ChatFileWriter }

export const attemptWriterOf = (by: ChatFileWriter): string =>
  JSON.stringify([by.by, 'deviceId' in by ? (by.deviceId ?? null) : null])

const attemptsOf = (manifest: ChatFileManifest, by: ChatFileWriter): WriterAttempts | undefined =>
  manifest.attempts?.find(({ writer }) => writer === attemptWriterOf(by))

/** What a writer's attempts must name. It changes whenever an attempt of theirs may be missing from the
 *  list, so within one a missing attempt was never here; no two writers share one. */
export const attemptEraOf = (manifest: ChatFileManifest, by: ChatFileWriter): string => {
  const era = manifest.era ?? ''
  const writer = sha256(Buffer.from(`${era} ${attemptWriterOf(by)}`)).slice(0, 16)
  return `${era}.${writer}.${attemptsOf(manifest, by)?.cleared ?? 0}`
}

/** The attempt as noted: any up to `n` that comes later is refused. `mine` is the version holding
 *  its text, which is not the newest one when it was merged. */
export function withAttempt(
  manifest: ChatFileManifest,
  { attempt, by }: NumberedAttempt,
  mine?: number
): ChatFileManifest {
  if (!attempt) {
    return manifest
  }
  const { key, n } = attempt
  const before = attemptsOf(manifest, by)
  const editor = before?.editors.find((entry) => entry.key === key)
  const others = (before?.editors ?? []).filter((entry) => entry !== editor)
  const full = others.length >= EDITORS_MAX
  const writers = (manifest.attempts ?? []).filter((entry) => entry !== before)
  const crowded = writers.length >= WRITERS_MAX
  return {
    ...manifest,
    ...(crowded ? { era: crypto.randomUUID() } : {}),
    attempts: [
      ...(crowded ? [] : writers),
      {
        writer: attemptWriterOf(by),
        cleared: (before?.cleared ?? 0) + (full ? 1 : 0),
        editors: [
          ...(full ? [] : others),
          { key, seen: n, landed: mine === undefined ? editor?.landed : { n, mine } }
        ]
      }
    ]
  }
}

/** Why an attempt may not write: the list can't tell of the ones before it, or a newer one was here. */
export function attemptRefusal(
  manifest: ChatFileManifest,
  { attempt, by }: NumberedAttempt
): { status: 'resync'; era: string } | { status: 'superseded'; seen: number } | null {
  if (!attempt) {
    return null
  }
  const era = attemptEraOf(manifest, by)
  if (attempt.era !== era) {
    return { status: 'resync', era }
  }
  const seen = attemptsOf(manifest, by)?.editors.find(({ key }) => key === attempt.key)?.seen
  return seen !== undefined && seen >= attempt.n ? { status: 'superseded', seen } : null
}

/** What a save goes on from: the version its last unanswered attempt made, else the base it names.
 *  Undefined when that can't be told, which leaves it to the person. */
export async function baseOfAttempt(
  folder: string,
  manifest: ChatFileManifest,
  base: ChatFileBase | undefined,
  { attempt, by }: NumberedAttempt
): Promise<KeptVersion | undefined> {
  if (attempt?.since !== undefined) {
    const { since, key } = attempt
    const landed = attemptsOf(manifest, by)?.editors.find((entry) => entry.key === key)?.landed
    if (landed && landed.n > since) {
      return manifest.versions.find(({ revision }) => revision === landed.mine)
    }
    if (attempt.lost) {
      return undefined
    }
  }
  return baseVersionOf(folder, manifest, base)
}
