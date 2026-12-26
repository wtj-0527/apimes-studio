function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export function offlineDelay(count: number) {
  return Math.min(30000, 1000 * 2 ** count)
}

export class FirstConnection {
  error?: string
  private attempts = 0
  private readonly lifetime = new AbortController()
  private readonly timeout = setTimeout(() => {
    this.error = 'peer_offline'
    this.stop()
  }, 35000)

  constructor(
    private close: () => void,
    private current = () => true
  ) {}

  finish() {
    clearTimeout(this.timeout)
    this.lifetime.abort()
  }

  stop() {
    this.finish()
    this.close()
  }

  async acquire<T>(lease: () => Promise<T>, signal: AbortSignal) {
    const active = AbortSignal.any([signal, this.lifetime.signal])
    while (!active.aborted && this.current()) {
      try {
        const ticket = await lease()
        active.throwIfAborted()
        this.error = undefined
        return ticket
      } catch (error) {
        if (!active.aborted && error instanceof Error) {
          this.error = error.message
        }
        if (!(error instanceof Error) || error.message !== 'peer_offline') {
          throw error
        }
        await delay(offlineDelay(++this.attempts), active)
      }
    }
    throw new Error('closed')
  }
}

export function nextHold(previous: number) {
  const count = Math.min(5, previous + 1)
  return { until: performance.now() + offlineDelay(count), count }
}
