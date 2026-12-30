const RETRY_WAITS_MS = [1_000, 3_000, 5_000] as const

/** Calls `read` until it answers, one call at a time with a pause after each failure, or until `stopped`. */
export async function readUntilAnswered<T>(
  read: () => Promise<T | null>,
  stopped: () => boolean,
  pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
): Promise<T | null> {
  for (let failures = 0; !stopped(); failures += 1) {
    const answer = await read()
    if (answer !== null) {
      return answer
    }
    await pause(RETRY_WAITS_MS[Math.min(failures, RETRY_WAITS_MS.length - 1)]!)
  }
  return null
}
