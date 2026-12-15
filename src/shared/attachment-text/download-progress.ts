export function measureProgress(
  current: { bytes: number; total: number },
  previous: { bytes: number; time: number },
  time: number
) {
  const elapsed = time - previous.time
  return {
    ...current,
    percent: current.total ? Math.floor((current.bytes * 100) / current.total) : 0,
    speed:
      elapsed > 0 ? Math.max(0, Math.round(((current.bytes - previous.bytes) * 1000) / elapsed)) : 0
  }
}
