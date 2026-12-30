const RETRY_WAITS_MS = [1_000, 3_000, 5_000] as const

/** Calls `read` until it answers, one call at a time with a pause after each failure. Null: it gave
 *  up, after the last wait's try or at once on a failure that `isFinal`; or `stopped`. */
export async function readUntilAnswered<T>(
  read: () => Promise<T>,
  { stopped, isFinal }: { stopped: () => boolean; isFinal: (error: unknown) => boolean },
  pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
): Promise<{ value: T } | null> {
  for (const waitMs of [...RETRY_WAITS_MS, null]) {
    try {
      return { value: await read() }
    } catch (error) {
      if (waitMs === null || isFinal(error)) {
        return null
      }
    }
    await pause(waitMs)
    if (stopped()) {
      return null
    }
  }
  return null
}
