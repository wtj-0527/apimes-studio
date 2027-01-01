'use strict'

// Load lazily because non-Windows installs have no addon, including during test collection.
let addon = null
function getAddon() {
  addon ??= require('./build/Release/apimes_studio_windows_power.node')
  return addon
}

module.exports = {
  outputVolume: (level, muted) => getAddon().outputVolume(level, muted),
  POWER_REQUEST_SYSTEM: 1,
  POWER_REQUEST_DISPLAY: 2,
  POWER_REQUEST_EXECUTION: 4,
  acquirePowerRequest: (reason, types) => getAddon().acquirePowerRequest(reason, types),
  releasePowerRequest: (request) => getAddon().releasePowerRequest(request),
  isModernStandbyCapable: () => getAddon().isModernStandbyCapable()
}
