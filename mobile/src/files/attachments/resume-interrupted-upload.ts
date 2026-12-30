/** The request got no answer, as opposed to the computer refusing it. */
export class UploadInterruptedError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Upload interrupted', { cause })
  }
}

// The computer still holds these uploads; starting again returns the position it confirmed.
const HOST_POSITION_CHANGED =
  /Upload is busy|out of order|still being written|already being written/
const RETRY_DELAYS_MS = [500, 2_000, 5_000, 10_000]

function isResumable(error: unknown): boolean {
  return (
    error instanceof UploadInterruptedError ||
    (error instanceof Error && HOST_POSITION_CHANGED.test(error.message))
  )
}

export function throwAsInterrupted(error: unknown): never {
  throw new UploadInterruptedError(error)
}

/** Repeats a resumable upload when the link fails under it, giving up once retries stop moving bytes. */
export async function resumeInterruptedUpload<T>(
  upload: () => Promise<T>,
  options: {
    confirmed: () => number
    /** False once another owner (a reconnect, a removal) takes the file over. */
    active: () => boolean
    onInterrupted: () => void
    wait?: (ms: number) => Promise<void>
  }
): Promise<T> {
  const wait = options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  let failures = 0
  for (;;) {
    const before = options.confirmed()
    try {
      return await upload()
    } catch (error) {
      failures = options.confirmed() > before ? 0 : failures + 1
      if (!options.active() || !isResumable(error) || failures >= RETRY_DELAYS_MS.length) {
        throw error
      }
      options.onInterrupted()
      await wait(RETRY_DELAYS_MS[failures]!)
      if (!options.active()) {
        throw error
      }
    }
  }
}
