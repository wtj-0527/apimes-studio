export function startUpdatePolling(read: () => Promise<boolean>, delay: number) {
  let stopped = false
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const refresh = async () => {
    if (stopped) {
      return
    }
    clearTimeout(timer)
    const current = ++generation
    await read()
    // A settings event can start a newer read before this one finishes.
    if (!stopped && current === generation) {
      timer = setTimeout(() => void refresh(), delay)
    }
  }

  void refresh()
  return {
    refresh,
    stop() {
      stopped = true
      clearTimeout(timer)
    }
  }
}
