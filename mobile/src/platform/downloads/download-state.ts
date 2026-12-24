export const MAX_DOWNLOAD = 2 * 1024 ** 3
export const EXPIRES_AFTER = 7 * 86400000

export function resumeOffset(size: number, stamp: string, previous: string | null, length: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_DOWNLOAD) {
    throw new RangeError('Invalid file size')
  }
  return stamp === previous && Number.isSafeInteger(length) && length >= 0 && length <= size
    ? length
    : 0
}

export function checkedOffset(
  size: number,
  stamp: string,
  previous: string | null,
  length: number,
  free: number
) {
  const offset = resumeOffset(size, stamp, previous, length)
  if (free < size - offset) {
    throw new Error('ENOSPC')
  }
  return offset
}

export class DownloadQueue<T extends { id: string; key: string }> {
  readonly tasks: T[] = []
  private active?: { task: T; controller: AbortController }
  private owner?: (task: T, signal: AbortSignal) => Promise<void>
  constructor(
    private changed: () => void,
    private error: (task: T, error: unknown) => void
  ) {}
  add(task: T) {
    const existing = this.tasks.find((item) => item.key === task.key)
    if (existing) {
      return existing
    }
    this.tasks.push(task)
    this.changed()
    this.pump()
    return task
  }
  handoff(owner?: (task: T, signal: AbortSignal) => Promise<void>) {
    if (owner === this.owner) {
      return
    }
    this.owner = owner
    this.active?.controller.abort()
    this.pump()
  }
  remove(task: T) {
    const index = this.tasks.indexOf(task)
    if (index === -1) {
      return
    }
    this.tasks.splice(index, 1)
    if (this.active?.task === task) {
      this.active.controller.abort()
    }
    this.changed()
    this.pump()
  }
  private pump() {
    const task = this.tasks[0]
    if (this.active || !this.owner || !task) {
      return
    }
    const controller = new AbortController()
    this.active = { task, controller }
    void this.owner(task, controller.signal)
      .catch((error) => {
        if (!controller.signal.aborted) {
          this.error(task, error)
        }
      })
      .finally(() => {
        this.active = undefined
        this.pump()
      })
  }
}

export function verifyDownloadHost(
  expected: string,
  current: string | undefined,
  stored: string | null,
  paired: string
) {
  return expected === current && !!stored && stored === paired
}
