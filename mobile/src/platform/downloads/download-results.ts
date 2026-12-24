import type { FileProgress } from '../file-sharing/file-sharer-contract'
import type { SavedAndroidAttachment } from '../file-sharing/save-android-attachment'
import type { Task } from './downloads'

const completed = new Map<string, { hostId: string; file?: SavedAndroidAttachment }>()
export function rememberDownload(task: Task, file?: SavedAndroidAttachment) {
  if ('attachmentPath' in task.request) {
    completed.set(task.key, { hostId: task.hostId, file })
  }
}
export function savedDownload(key: string) {
  return completed.get(key)?.file
}
export function forgetDownloads(hostId: string) {
  for (const [key, item] of completed) {
    if (item.hostId === hostId) {
      completed.delete(key)
    }
  }
}
export function downloadSample(key: string, task?: Task): FileProgress | undefined {
  if (!task) {
    return completed.has(key) ? { bytes: 0, total: 0, state: 'done' } : undefined
  }
  return {
    ...(task.progress ?? { bytes: 0, total: 0 }),
    state:
      task.paused || task.fallback
        ? 'paused'
        : task.waiting
          ? 'waiting'
          : task.changed
            ? 'changed'
            : 'running'
  }
}
