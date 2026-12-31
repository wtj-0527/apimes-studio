// Which numbered attempt of which editor made which version, kept in the same list as the versions.
import type { ChatFileAttempt } from '#shared/chat-files/chat-file-attempt'
import type { ChatFileBase } from '#shared/chat-files/chat-file-edit'
import { baseVersionOf } from './chat-file-kept-text'
import type { ChatFileManifest, KeptVersion } from './chat-file-manifest'

/** Editors remembered per file. Past it the one unheard of longest goes, and `forgotten` says up to
 *  which version nobody can tell any more whether an attempt landed. */
const EDITORS_MAX = 50

/** The attempt as noted: any up to `n` that comes later is refused. `mine` is the version holding
 *  its text, which is not the newest one when it was merged. */
export function withAttempt(
  manifest: ChatFileManifest,
  attempt: ChatFileAttempt | undefined,
  landed?: { mine: number; at: number }
): ChatFileManifest {
  if (!attempt) {
    return manifest
  }
  const { key, n } = attempt
  const before = manifest.attempts?.find((entry) => entry.key === key)
  const all = [
    ...(manifest.attempts ?? []).filter((entry) => entry !== before),
    { key, seen: n, landed: landed ? { n, ...landed } : before?.landed }
  ]
  const dropped = all.splice(0, Math.max(0, all.length - EDITORS_MAX))
  const forgotten = Math.max(
    manifest.forgotten ?? 0,
    ...dropped.map((entry) => entry.landed?.at ?? 0)
  )
  return { ...manifest, attempts: all, ...(forgotten > 0 ? { forgotten } : {}) }
}

/** The newest attempt already seen, when `attempt` is no newer. */
export function supersededBy(
  manifest: ChatFileManifest,
  attempt: ChatFileAttempt | undefined
): number | null {
  const seen = manifest.attempts?.find(({ key }) => key === attempt?.key)?.seen
  return attempt && seen !== undefined && seen >= attempt.n ? seen : null
}

/** What a save goes on from: the version its last unanswered attempt made, else the base it names.
 *  Undefined when that can't be told, which leaves it to the person. */
export async function baseOfAttempt(
  folder: string,
  manifest: ChatFileManifest,
  base: ChatFileBase | undefined,
  attempt: ChatFileAttempt | undefined
): Promise<KeptVersion | undefined> {
  const since = attempt?.since
  if (since !== undefined) {
    const landed = manifest.attempts?.find(({ key }) => key === attempt?.key)?.landed
    if (landed && landed.n > since) {
      return manifest.versions.find(({ revision }) => revision === landed.mine)
    }
    const { forgotten } = manifest
    if (forgotten !== undefined) {
      // The oldest version with that text, since the base may be any of them.
      const oldest = await baseVersionOf(folder, manifest, base, true)
      if (!oldest || oldest.revision < forgotten) {
        return undefined
      }
    }
  }
  return baseVersionOf(folder, manifest, base)
}
