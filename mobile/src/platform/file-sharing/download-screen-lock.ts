import {
  createMicrophoneScreenLock,
  type ScreenLockDevice
} from '../audio-capture/microphone-screen-lock'

export function createDownloadScreenLock(device: ScreenLockDevice) {
  const lock = createMicrophoneScreenLock(device, 'apimes-file-download')
  let active = 0

  return (signal: AbortSignal) => {
    let released = signal.aborted
    function release() {
      if (released) {
        return
      }
      released = true
      signal.removeEventListener('abort', release)
      if (--active === 0) {
        lock.release()
      }
    }
    if (!released) {
      if (++active === 1) {
        lock.hold()
      }
      signal.addEventListener('abort', release)
    }
    return release
  }
}
