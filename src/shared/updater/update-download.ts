import { createTransferMeter } from '../transfer-progress/transfer-meter'
import type { UpdateDownload } from './update-status-types'

/** Adds the speed that clients before the shared transfer line still read from a status. */
export function createUpdateMeter(now = Date.now) {
  const meter = createTransferMeter(now)
  return (sample: UpdateDownload): UpdateDownload => {
    const { transferred, total, bytesPerSecond } = sample
    if (transferred == null || !Number.isFinite(transferred)) {
      return sample
    }
    meter.add(transferred, total ?? 0)
    return { transferred, total, bytesPerSecond: meter.read().speed ?? bytesPerSecond }
  }
}
