// A replacement query waits for the original deadline, even under continuous activity.
export async function waitForHistorySlot(
  starts: Map<string, number>,
  key: string,
  signal: AbortSignal
) {
  while (!signal.aborted) {
    const now = Date.now()
    const delay = (starts.get(key) ?? -Infinity) + 60000 - now
    if (delay <= 0) {
      starts.set(key, now)
      return
    }
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, delay)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
  throw new Error('History read cancelled')
}
