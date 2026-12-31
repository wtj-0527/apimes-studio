import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

const MAX_ENTRIES = 50
// A retry loop repeats the same few lines; fold them so it cannot push the first cause out.
const REPEAT_SCAN_ENTRIES = 6
const SAVE_DELAY_MS = 1_000
// 50 entries need about 10 KB; anything much larger is not ours.
const MAX_FILE_BYTES = 64 * 1024

/** Identical repeats fold: `at` is the last one, `firstAt` the first. */
export const historyEntryFields = () => ({
  at: z.iso.datetime(),
  count: z.number().int().positive().optional(),
  firstAt: z.iso.datetime().optional()
})
type HistoryEntry = { at: string; count?: number; firstAt?: string }

/**
 * A short record that outlives a restart, for a drop people report hours later: the trace bundle
 * only looks back 30 minutes. `schema` decides what may be written, and again what is read back.
 */
export function createDiagnosticHistory<E extends HistoryEntry>(options: {
  schema: () => z.ZodType<E>
  same: (a: E, b: E) => boolean
  /** Entries before the last one of these never fold, so each side of it keeps its own time. */
  boundary: (entry: E) => boolean
  fold?: (prior: E, next: E) => E
}) {
  let entries: E[] = []
  let filePath: string | null = null
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let opening: Promise<void> | null = null
  let saving = Promise.resolve()

  function scheduleSave(): void {
    if (filePath !== null && saveTimer === null) {
      saveTimer = setTimeout(() => void flush(), SAVE_DELAY_MS)
      saveTimer.unref?.()
    }
  }

  /** Saves what is waiting, one save at a time; quit calls it so the last second is usually kept. */
  async function flush(): Promise<void> {
    if (opening) {
      await opening
    }
    if (filePath !== null && saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
      const path = filePath
      saving = saving.then(() => save(path))
    }
    return saving
  }

  async function load(path: string): Promise<void> {
    let saved: (E | null)[] = []
    try {
      // Left by a run that died while saving.
      await rm(draftPath(path), { force: true })
      if ((await stat(path)).size <= MAX_FILE_BYTES) {
        const file: unknown = JSON.parse(await readFile(path, 'utf8'))
        saved = z.array(options.schema().nullable().catch(null)).parse(file)
      }
    } catch {
      // First run, or a damaged file: start over.
    }
    entries = [...saved.filter((entry) => entry !== null), ...entries].slice(-MAX_ENTRIES)
    filePath = path
    scheduleSave()
  }

  async function save(path: string): Promise<void> {
    const draft = draftPath(path)
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(draft, JSON.stringify(entries), { mode: 0o600 })
      await rename(draft, path)
    } catch {
      // Diagnostics must not disturb the link they record; the next event tries again.
      await rm(draft, { force: true }).catch(() => {})
    }
  }

  return {
    entries: (): readonly E[] => entries,
    flush,
    /** Loads what the last run saved, then starts saving. Never called where local diagnostics are off. */
    open(path: string): Promise<void> {
      opening ??= load(path).finally(() => {
        opening = null
      })
      return opening
    },
    record(entry: E): void {
      const boundary = entries.findLastIndex(options.boundary)
      const index = entries.findLastIndex((prior) => options.same(prior, entry))
      const repeats = index > Math.max(boundary, entries.length - 1 - REPEAT_SCAN_ENTRIES)
      const [prior] = repeats ? entries.splice(index, 1) : []
      entries.push(
        prior
          ? {
              ...(options.fold?.(prior, entry) ?? entry),
              count: (prior.count ?? 1) + 1,
              firstAt: prior.firstAt ?? prior.at
            }
          : entry
      )
      entries = entries.slice(-MAX_ENTRIES)
      scheduleSave()
    }
  }
}

const draftPath = (path: string): string => `${path}.tmp`
